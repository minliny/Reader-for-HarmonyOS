import type { UIContext } from '@ohos.arkui.UIContext';
import { canUseReaderNativeHostSurface, resolveReaderCustomSurfacePaint, type ReaderCustomSurfacePaint, type ReaderNavigationPreferences,
  type ReaderSurfaceMaterialRole } from '../../../common/HarmonyCapabilityPolicy';
import { readerHarmonyCapabilities } from '../../../common/HarmonyCapabilityProbe';
import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { READER_LAYOUT_DEBUG_BUILD, READER_LAYOUT_INPUT_SUBTREE_BLOCKED } from '../../../ui/foundation/ReaderLayoutInvariantSignals';
import { readerMotionAnimateParam, readerMotionReducedFadeParam } from '../../../ui/foundation/ReaderMotionPolicy';
import { readerAnimatePress, readerPressPointer } from '../../../ui/foundation/ReaderPressMotion';
import { TOK_RADIUS_XL } from '../../../ui/foundation/ReaderTokens';
import { readerBottomSheetBottomPadding, readerBottomSheetViewport } from '../../../ui/layout/ReaderOverlayGeometry';
import { readerWindowMetrics } from '../../../ui/foundation/ReaderWindowEnvironment';
import type { LayoutInvariantTag } from '../../../ui/layout/LayoutInvariantEvaluator';
import type { ReaderEditingVisibility } from '../../../ui/layout/ReaderEditingVisibility';
import { ReaderActionMenuSurface } from '../../../ui/surfaces/ReaderActionMenuSurface';
import { ReaderTransientToast } from '../../../ui/feedback/ReaderTransientToast';
import { ReaderBottomSheet } from '../../../ui/surfaces/ReaderBottomSheet';
import { ReaderBoundedSurface } from '../../../ui/surfaces/ReaderBoundedSurface';
import { ReaderBoundedSurfaceHeader } from '../../../ui/surfaces/ReaderBoundedSurfaceHeader';
import { ReaderPanelFrame } from '../../../ui/surfaces/ReaderPanelFrame';
import { defaultNavigationPreferences, ReaderFrostedSurfaceModifier, ReaderModalScrimModifier, readerCustomSurfacePaint }
  from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { readerFrostedPanelMaterial, readerSurfaceDensityBucket, readerSurfaceLayerSpec, readerSurfaceShadowOptions, resolveSheetSpec }
  from '../../../ui/surfaces/ReaderSurfaceSpecs';
import { readerControlPanelLayerPaint } from '../../../ui/surfaces/ReaderReadingPanelPaint';
import { ReaderControlChapterProgressCard } from './ReaderControlChapterProgressCard';
import {
  resolveReaderControlPageBookmarkCount,
  resolveReaderControlPageBookmarkState,
} from '../presentation/ReaderBookmarkProjection';
import { headerTitle, READER_CONTROL_HEADER_TOUCH_SIZE, ReaderControlHeaderChrome,
  ReaderControlHeaderScene } from './ReaderControlHeaderChrome';
import {
  READER_CONTROL_HOME_SECTION_GAP,
  READER_CONTROL_MOTION_NAVIGATION_HEIGHT,
  readerControlActorVisible,
  readerControlHasFullContentSurface,
  readerControlHasQuickContentSurface,
  resolveReaderControlMoreSheetBudget,
  type ReaderControlActorFrame,
  type ReaderControlBackdropRect,
  type ReaderControlMoreSheetBudget,
  type ReaderControlMotionFrame,
} from './ReaderControlLayout';
import { ReaderControlModuleNavigation, type ReaderControlNavigationModule } from './ReaderControlModuleNavigation';
import { ReaderControlPanelModuleContent, ReaderControlPanelModuleScene } from './ReaderControlPanelModuleContent';
import {
  ReaderControlBrightnessRail,
  ReaderControlQuickHomeActions,
  ReaderControlQuickHomeOwner,
  ReaderControlQuickHomePaint,
} from './ReaderControlQuickHome';
import {
  ReaderControlFactDelivery,
  defaultReaderControlIntent,
  openReaderControlMoreSheet,
  readerControlContentLocation,
  readerControlIsDirectSheet,
  readerControlTargetLocation,
  readerMoreDismissTarget,
  readerMoreSheetIntentHandler,
  type ReaderControlDocumentSnapshot,
  type ReaderControlFactWatch,
  type ReaderControlGeometrySnapshot,
  type ReaderControlIntent,
  type ReaderControlIntentHandler,
  type ReaderControlIntentResult,
  type ReaderControlLaunchSnapshot,
  type ReaderControlLocation,
  type ReaderControlModule,
  type ReaderControlMoreSheetMode,
  type ReaderControlPanelFacts,
  type ReaderControlPlaybackSnapshot,
  type ReaderControlPreferencesSnapshot,
  type ReaderControlSessionState,
  type ReaderControlTemporaryInputKind,
} from '../presentation/ReaderControlState';
import {
  resolveMoreSheetClosePlan,
  resolveMoreSheetTemporaryLayerDispatch,
} from '../presentation/ReaderControlMoreSheetState';
import {
  ReaderControlTopBar,
  ReaderControlTopBarActions,
  ReaderControlTopBarBack,
  ReaderControlTopBarOwner,
  ReaderControlTopBarPaint,
  ReaderControlShortWindowActions,
  type ReaderControlTopBarView,
} from './ReaderControlTopBar';
import {
  ReaderControlPanelMotionPaint, ReaderControlPanelRuntimeHost, ReaderControlPanelScrim,
  type ReaderControlPanelRuntimeEnvironment,
} from './ReaderControlPanelSurface';
import type { ReaderSessionMorphSourceKind } from './ReaderSessionMorphState';
import { readerControlExtentFits } from './ReaderLayoutGeometry';

@Observed
export class ReaderControlPanelFrame implements ReaderControlPanelFacts {
  @Track readonly geometry: ReaderControlGeometrySnapshot;
  @Track readonly launch: ReaderControlLaunchSnapshot;
  @Track readonly document: ReaderControlDocumentSnapshot;
  @Track readonly preferences: ReaderControlPreferencesSnapshot;
  @Track readonly playback: ReaderControlPlaybackSnapshot;

  constructor(facts: ReaderControlPanelFacts) {
    this.geometry = facts.geometry;
    this.launch = facts.launch;
    this.document = facts.document;
    this.preferences = facts.preferences;
    this.playback = facts.playback;
  }
}

interface ReaderMoreSheetPresentation { generation: number; scene: ReaderControlPanelModuleScene; }
interface ReaderPanelFrameProps { frame: ReaderControlMotionFrame; }
interface ReaderPanelSurfaceProps extends ReaderPanelFrameProps { direct: boolean; }
interface ReaderContentFillProps extends ReaderPanelFrameProps { full: boolean; }

interface ReaderControlShellPaint {
  inner: ReaderFrostedSurfaceModifier;
  outer: ReaderControlShellElevation;
}

class ReaderControlShellElevation implements AttributeModifier<CommonAttribute> {
  private readonly outline: OutlineOptions;
  private readonly shadow: ShadowOptions;
  private readonly clip: boolean;

  constructor(outline: OutlineOptions, shadow: ShadowOptions, clip: boolean) {
    this.outline = outline;
    this.shadow = shadow;
    this.clip = clip;
  }

  applyNormalAttribute(instance: CommonAttribute): void {
    instance.outline(this.outline).shadow(this.shadow).clip(this.clip);
  }
}

@Component
export struct ReaderControlPanel {
  @ObjectLink @Watch('onPanelFrameChanged') panelFrame: ReaderControlPanelFrame;
  onIntent: ReaderControlIntentHandler = defaultReaderControlIntent;
  private deliveredFrame: ReaderControlPanelFrame | undefined = undefined;
  private readonly factDelivery = new ReaderControlFactDelivery();
  private cachedScrimKey: string = '';
  private cachedScrimModifier: ReaderModalScrimModifier | undefined = undefined;
  private readonly shellPaintCache = new Map<string, ReaderControlShellPaint>();
  private cachedMoreSheetPresentation: ReaderMoreSheetPresentation | undefined = undefined;
  private lastDismissRevision: number = 0;
  private lastRetireRevision: number = 0;

  @State private motionPaint: ReaderControlPanelMotionPaint = new ReaderControlPanelMotionPaint();
  private moreEditorOpen: boolean = false;
  @State private moreEditorDismissRevision: number = 0;
  @State private moreSheetMode: ReaderControlMoreSheetMode = '';
  @State private moreSheetVisible: boolean = false;
  @State private moreSheetNetWidth: number = 0;
  @State private moreSheetNetHeight: number = 0;
  private moreSheetGeneration: number = 0;
  @State private editingOffsetY: number = 0;
  @State private directSheetEditingOffsetY: number = 0;
  @State private nativeDirectSheetBodyWidth: number = 0;
  @State private nativeDirectSheetBodyHeight: number = 0;
  @State private nativeDirectSheetMounted: boolean = false;
  @StorageProp('readerControlAlignment') @Watch('refreshDockPlacement') private manualControlAlignment: string = 'center';
  @StorageProp('readerAppForeground') @Watch('refreshDockPlacement') private gripForeground: boolean = true;
  @StorageProp('readerWindowMetricsRevision') @Watch('onEditingWindowChanged') private editingMetricsRevision: number = 0;
  @StorageProp('readerAppScheme') @Watch('syncNativeDirectSheetMount') private appScheme: string = 'day';
  @StorageProp('readerSystemScheme') @Watch('syncNativeDirectSheetMount') private systemScheme: string = 'day';
  @StorageProp('readerNavigationAppearancePreferences') @Watch('syncNativeDirectSheetMount')
  private navigationPreferences: ReaderNavigationPreferences = defaultNavigationPreferences();
  @Link @Watch('onControlSessionChanged') controlSession: ReaderControlSessionState;
  @State private pageBookmarkFill: number = 0;
  @State private pageBookmarkTuck: number = 1;
  @State private quickOrModulePress: string = '';
  private quickOrModulePointer: number = -1;

  private readonly motionEnvironment: ReaderControlPanelRuntimeEnvironment = {
    facts: (): ReaderControlPanelFacts => this.currentFacts(),
    paint: (): ReaderControlPanelMotionPaint => this.motionPaint,
    context: (): UIContext => this.getUIContext(),
    usesNativeDirectSheet: (): boolean => this.usesNativeDirectSheet(),
    linkedSession: (): ReaderControlSessionState => this.controlSession,
    publishSession: (session: ReaderControlSessionState): void => { this.controlSession = session; },
    intent: (intent: ReaderControlIntent): ReaderControlIntentResult => this.onIntent(intent),
    hasIntent: (): boolean => this.onIntent !== defaultReaderControlIntent,
    editingOffset: (): number => this.editingOffsetY,
    setEditingOffset: (offset: number): void => { this.editingOffsetY = offset; },
    directSheetEditingOffset: (): number => this.directSheetEditingOffsetY,
    setDirectSheetEditingOffset: (offset: number): void => { this.directSheetEditingOffsetY = offset; },
    alignmentPreference: (): string => this.manualControlAlignment,
    foreground: (): boolean => this.gripForeground,
    holdsPlacement: (): boolean => this.quickHome.holdingPlacement(),
    syncProgress: (): void => this.quickHome.syncProgressInput(),
    admitInitialBookmark: (): void => {
      this.pageBookmarkFill = this.currentFacts().document.bookmarks.pageStatus === 'bookmarked' ? 1 : 0;
    },
    canStepChapter: (direction: number): boolean => this.quickHome.canStepChapter(direction),
    topBarMenuVisible: (): boolean => this.topBarOwner.menuVisible(),
    dismissTopBarMenu: (): void => this.topBarOwner.dismissMoreMenu(),
    topBarRectangle: (): ReaderControlBackdropRect => this.topBarOwner.topBarRect(),
  };
  private readonly motion: ReaderControlPanelRuntimeHost = new ReaderControlPanelRuntimeHost(this.motionEnvironment);

  private readonly geometry = this.motion.layoutGeometry;

  @State private topBarPaint: ReaderControlTopBarPaint = new ReaderControlTopBarPaint();
  @State private quickHomePaint: ReaderControlQuickHomePaint = new ReaderControlQuickHomePaint();

  private readonly topBarView: ReaderControlTopBarView = {
    paint: (): ReaderControlTopBarPaint => this.topBarPaint,
    geometry: (): ReaderControlGeometrySnapshot => this.currentFacts().geometry,
    document: (): ReaderControlDocumentSnapshot => this.currentFacts().document,
    contentWidth: (): number => this.geometry.baseLayoutFrame().content.width,
    runtimeMounted: (): boolean => this.motion.mounted(),
    scheme: (): string => this.appScheme,
    buildLeading: (): void => { this.controlTopBarLeading(); },
    buildTrailing: (): void => { this.controlTopBarTrailing(); },
    uiContext: (): UIContext => this.getUIContext(),
    popupMaterial: (): ReaderCustomSurfacePaint => this.surfaceMaterial('popoverMenu'),
    directSheetVisible: (): boolean => this.geometry.directSheetVisible(),
    shortHomeContentInput: (): boolean => !this.geometry.directSheetVisible() &&
      this.motion.baseContentLocation().level === 'home' && this.motion.contentInputEnabled(),
    currentOwnerScope: (): string => this.motion.currentMoreMenuOwnerScope(),
    topBarTranslateY: (): number => this.motionPaint.topBarTranslateY,
    topBarOpacity: (): number => this.motionPaint.topBarOpacity,
    topBarPresented: (): boolean => this.motionPaint.visualVisibilityProgress > 0,
    topBarAnimating: (): boolean => this.motionPaint.visibilityAnimating,
    guardAction: (action: () => void): (() => void) => this.motion.controlActionHandler(action),
    onIntent: (intent: ReaderControlIntent): ReaderControlIntentResult => this.onIntent(intent),
    syncProgressInput: (): void => this.quickHome.syncProgressInput(),
    refreshDockPlacement: (): void => this.motion.refreshDockPlacement(),
    reportBackdropRegions: (): void => this.motion.reportBackdropRegions(),
  };
  private readonly topBarOwner = new ReaderControlTopBarOwner(this.topBarView);

  private readonly quickHome = new ReaderControlQuickHomeOwner({
    paint: (): ReaderControlQuickHomePaint => this.quickHomePaint,
    geometry: {
      topBarVisible: (): boolean => this.currentFacts().geometry.layout.topBarVisible,
      brightnessFrame: (): ReaderControlActorFrame => this.geometry.baseLayoutFrame().brightness,
      scheme: (): string => this.appScheme,
      reducedMotion: (): boolean => this.currentFacts().geometry.reduceMotion,
      fontScale: (): number => this.currentFacts().geometry.fontScale,
      frosted: (): boolean => this.surfaceMaterial('controlPanel').frosted,
    },
    reading: {
      document: (): ReaderControlDocumentSnapshot => this.currentFacts().document,
      directoryEntries: (): LocalReadingTocEntry[] => this.currentDirectoryEntries(),
      brightness: () => this.currentFacts().preferences.brightness,
    },
    input: {
      openRevision: (): number => this.currentFacts().geometry.openRevision,
      lifecycle: (): number => this.motion.mountGeneration(),
      runtimeTicket: (): number => this.motion.visualState().epoch,
      temporaryLayer: (): ReaderControlTemporaryInputKind => this.currentFacts().geometry.temporary.layer,
      mounted: (): boolean => this.motion.mounted(),
      canUseContent: (): boolean => !this.geometry.directSheetVisible() && this.motion.contentInputEnabled(),
      menuVisible: (): boolean => this.topBarOwner.menuVisible(),
      pressed: (): string => this.quickOrModulePress,
      location: (): ReaderControlLocation => this.motion.baseContentLocation(),
    },
    effects: {
      uiContext: (): UIContext => this.getUIContext(),
      observePress: (event: TouchEvent, action: string, enabled: boolean): void => this.observeQuickOrModulePress(event, action, enabled),
      captureAction: (): (() => boolean) => this.motion.controlCallbackGuard(),
      placementChanged: (): void => this.motion.refreshDockPlacement(),
      navigateDirectory: (): void => this.motion.requestPage('moduleDirectory'),
      navigateSearch: (): void => this.motion.promoteSearch(),
      intent: (intent: ReaderControlIntent): ReaderControlIntentResult => this.onIntent(intent),
    },
  });

  private readonly headerScene = this.createHeaderScene(false);
  private readonly directSheetHeaderScene = this.createHeaderScene(true);
  private readonly moduleScene = this.createModuleScene(false);
  private readonly directSheetModuleScene = this.createModuleScene(true);

  private createHeaderScene(direct: boolean): ReaderControlHeaderScene {
    return new ReaderControlHeaderScene(
      {
        frame: (): ReaderControlMotionFrame => this.surfaceFrame(direct),
        location: (): ReaderControlLocation => this.surfaceLocation(direct),
        scheme: (): string => this.appScheme,
        frostedInner: (): boolean => !direct && this.surfaceMaterial('controlPanel').frosted,
        directSheetVisible: (): boolean => direct && this.geometry.directSheetVisible(),
        directSheetClosing: (): boolean => direct && this.motionPaint.directSheetClosing,
        titleAccessible: (): boolean => this.currentFacts().geometry.temporary.layer === '',
        showActionTarget: (): boolean => direct || !this.geometry.directSheetVisible(),
        actionInputEnabled: (): boolean => this.motion.controlActionInputEnabled(),
        pressed: (): boolean => this.quickOrModulePress === (direct ? 'collapse-sheet' : 'collapse'),
        reduceMotion: (): boolean => this.currentFacts().geometry.reduceMotion,
        observePress: (event: TouchEvent, enabled: boolean): void =>
          this.observeQuickOrModulePress(event, direct ? 'collapse-sheet' : 'collapse', enabled),
      },
      {
        guard: (action: () => void): (() => void) => this.motion.controlActionHandler(action),
        collapse: (): void => this.motion.collapseControl(),
      },
    );
  }

  private createModuleScene(direct: boolean, opening?: number): ReaderControlPanelModuleScene {
    const panelFrame = (): ReaderControlMotionFrame => this.surfaceFrame(direct);
    const isMoreSheet = opening !== undefined;
    const activeOpening = (): number | undefined => this.moreSheetVisible ? this.moreSheetGeneration : undefined;
    const activeSurface = (): boolean => isMoreSheet ? opening === activeOpening() : this.geometry.directSheetVisible() === direct;
    const sheetHandler = opening === undefined ? undefined : readerMoreSheetIntentHandler(opening, activeOpening,
      (intent: ReaderControlIntent): ReaderControlIntentResult => this.onIntent(intent));
    return new ReaderControlPanelModuleScene(
      (): ReaderControlPanelFacts => this.currentFacts(),
      (): ReaderControlIntentHandler => sheetHandler ?? this.onIntent,
      {
        location: (): ReaderControlLocation => isMoreSheet
          ? { level: 'secondary', module: (this.moreSheetMode === '' ? 'tts' : this.moreSheetMode) as ReaderControlModule,
              directoryTab: 'directory', form: 'full' }
          : this.surfaceLocation(direct),
        frame: panelFrame,
        expanded: (): boolean => this.currentFacts().geometry.layout.isExpanded(),
        integratedDirectoryDock: (): boolean => direct && this.usesNativeDirectSheet(),
        width: (): number => isMoreSheet
          ? (this.moreSheetNetWidth > 0 ? this.moreSheetNetWidth : this.moreSheetBudget().initialNetWidth)
          : (direct && this.usesNativeDirectSheet() && this.nativeDirectSheetBodyWidth > 0
            ? Math.max(0, this.nativeDirectSheetBodyWidth - 2 * resolveSheetSpec('reader-control-details').horizontalInset)
            : panelFrame().content.width),
        height: (): number => isMoreSheet
          ? (this.moreSheetNetHeight > 0 ? this.moreSheetNetHeight : this.moreSheetBudget().initialNetHeight)
          : (direct && this.usesNativeDirectSheet()
            ? this.nativeDirectSheetContentHeight()
            : (direct ? this.geometry.directSheetContentEditingHeight() : this.geometry.baseContentEditingHeight())),
        progress: (): number => isMoreSheet || direct ? 1 : panelFrame().progress,
      },
      {
        active: (module: string): boolean => activeSurface() && (isMoreSheet ? this.motion.contentInputEnabled() : this.motion.secondaryModuleInputEnabled(module)),
        editorCurrent: (module: 'search' | 'directory' | 'tts'): boolean => activeSurface() && this.motion.secondaryModuleInputEnabled(module),
        temporaryLayer: (module: string): ((active: boolean, kind?: ReaderControlTemporaryInputKind, endEditing?: () => void | Promise<void>) => void) =>
          isMoreSheet ? (active: boolean): void => {
            // Closing may release its own editor, never an editor opened by a later sheet.
            if (opening !== this.moreSheetGeneration) return;
            const dispatch = resolveMoreSheetTemporaryLayerDispatch(activeSurface(), this.moreSheetMode, module, active);
            if (!dispatch.accept) return;
            this.moreEditorOpen = dispatch.moreEditorOpen;
            if (dispatch.intent !== undefined) this.onIntent(dispatch.intent);
          } : this.motion.moduleTemporaryLayerHandler(module),
        editingHost: (): ReaderEditingVisibility => this.motion.editingVisibility(),
        listSessionKey: (): string => this.listSessionKey(),
        canStepChapter: (delta: number): boolean => this.quickHome.canStepChapter(delta),
        requestHome: (): void => {
          if (isMoreSheet) this.closeMoreSheet(opening);
          else this.motion.requestPage('home', 'module-back');
        },
        directoryTab: (tab: string): void => this.motion.requestDirectoryTab(tab),
        expandReplace: (): void => this.motion.expandReplace(),
        fontReorder: (active: boolean): void => this.motion.setAppearanceFontReorderActivity(active),
        mounted: (): boolean => this.motion.mounted(),
        visualEpoch: (): number => this.motion.visualState().epoch,
        openMore: (module: 'autoPage' | 'tts' | 'appearance' | 'settings'): void => { this.openMoreSheet(module); },
      },
      {
        visible: (kind: ReaderSessionMorphSourceKind): void => this.motion.onLaunchSourceVisible(kind),
        measured: (kind: ReaderSessionMorphSourceKind, left: number, top: number, width: number, height: number): void =>
          this.motion.reportSessionMorphSource(kind, left, top, width, height),
      },
    );
  }

  private openMoreSheet(module: 'autoPage' | 'tts' | 'appearance' | 'settings'): void {
    const mode = openReaderControlMoreSheet(this.controlSession, module);
    const resolved: ReaderControlMoreSheetMode = mode !== '' ? mode : module;
    // Retain the current presentation, including its input reservation, through onClosed.
    if (this.moreSheetMode !== '') return;
    this.clearQuickOrModulePress();
    this.moreSheetGeneration++;
    this.moreSheetVisible = true;
    this.moreEditorOpen = false;
    this.moreSheetNetWidth = 0;
    this.moreSheetNetHeight = 0;
    this.moreSheetMode = resolved;
    this.onIntent({ kind: 'temporaryLayerChange', active: true, layer: 'modal' });
    if (resolved === 'tts') this.onIntent({ kind: 'ttsConfigurationOpen' });
  }

  private closeMoreSheet(generation: number = this.moreSheetGeneration): void {
    const plan = resolveMoreSheetClosePlan({
      generation,
      activeGeneration: this.moreSheetGeneration,
      visible: this.moreSheetVisible,
      mode: this.moreSheetMode,
      editorOpen: this.moreEditorOpen,
    });
    if (!plan.close) return;
    // Retiring content loses dispatch immediately, including the editor's later unmount callback.
    if (plan.stopTtsAudition) this.onIntent({ kind: 'ttsAuditionStop' });
    if (plan.dismissEditor) this.moreEditorDismissRevision += 1;
    if (!plan.nextVisible) this.moreSheetVisible = false;
    this.moreEditorOpen = plan.nextEditorOpen;
  }

  private finishMoreSheet(generation: number): void {
    if (generation !== this.moreSheetGeneration || this.moreSheetVisible || this.moreSheetMode === '') return;
    this.moreSheetMode = '';
    this.moreSheetNetWidth = 0;
    this.moreSheetNetHeight = 0;
    this.cachedMoreSheetPresentation = undefined;
    this.onIntent({ kind: 'temporaryLayerChange', active: false, layer: '' });
  }

  private surfaceFrame(direct: boolean): ReaderControlMotionFrame {
    return direct ? this.geometry.directSheetLayoutFrame() : this.geometry.baseLayoutFrame();
  }

  private surfaceLocation(direct: boolean): ReaderControlLocation {
    return direct ? this.motion.contentLocation() : this.motion.baseContentLocation();
  }

  private usesNativeDirectSheet(): boolean {
    return !this.currentFacts().geometry.layout.isExpanded() &&
      canUseReaderNativeHostSurface(this.navigationPreferences, this.appScheme, this.systemScheme);
  }

  private nativeDirectSheetRequested(): boolean {
    const target = readerControlTargetLocation(this.controlSession);
    return !this.currentFacts().geometry.obscured && target.level === 'secondary' && readerControlIsDirectSheet(target.module);
  }

  private shouldMountNativeDirectSheet(): boolean {
    return this.usesNativeDirectSheet() && (this.nativeDirectSheetRequested() || this.nativeDirectSheetMounted);
  }

  private syncNativeDirectSheetMount(): void {
    if (!this.usesNativeDirectSheet()) {
      this.nativeDirectSheetMounted = false;
      this.nativeDirectSheetBodyWidth = 0;
      this.nativeDirectSheetBodyHeight = 0;
      return;
    }
    if (this.nativeDirectSheetRequested() && !this.nativeDirectSheetMounted) {
      this.nativeDirectSheetMounted = true;
    }
  }

  private classicDirectSheetToastBottomOffset(): number {
    this.editingMetricsRevision;
    const viewport = readerBottomSheetViewport(readerWindowMetrics());
    return Math.max(16, readerBottomSheetBottomPadding(viewport.bottomSafeInset, 12));
  }

  private nativeDirectSheetContentHeight(): number {
    this.editingMetricsRevision;
    const spec = resolveSheetSpec('reader-control-details');
    const viewport = readerBottomSheetViewport(readerWindowMetrics());
    const cap = Math.min(this.geometry.directSheetHeight(), viewport.viewport.height);
    if (this.nativeDirectSheetBodyHeight > 0) return Math.min(this.nativeDirectSheetBodyHeight, cap);
    const header = spec.handleTop + spec.handleHeight + spec.handleBottom + spec.titleBottom +
      Math.max(spec.closeSize, spec.titleHeight, Math.ceil(spec.titleLineHeight * this.currentFacts().geometry.fontScale));
    return Math.max(0, cap - header - readerBottomSheetBottomPadding(viewport.bottomSafeInset, spec.contentBottom));
  }

  @Builder
  private nativeDirectSheetHeader() {
    ReaderBoundedSurfaceHeader({
      specId: 'reader-control-details', title: headerTitle(this.surfaceLocation(true)),
      showCloseButton: true, closeFocusId: 'reader-control-collapse',
      actionEnabled: this.nativeDirectSheetRequested() && this.motion.controlActionInputEnabled(),
      onClose: (): void => { if (this.nativeDirectSheetRequested()) this.motion.closeDirectSheet(); },
    });
  }

  @Builder
  private nativeDirectSheetBody() {
    Column() {
      ReaderControlPanelModuleContent({ scene: this.directSheetModuleScene, launch: this.panelFrame.launch });
    }.id('reader-control-direct-sheet-content-host').width('100%').height('100%')
      .padding({ left: resolveSheetSpec('reader-control-details').horizontalInset,
        right: resolveSheetSpec('reader-control-details').horizontalInset })
      .clip(true);
  }

  @Builder
  private NativeDirectSheet() {
    ReaderBottomSheet({
      visible: this.nativeDirectSheetRequested(),
      specId: 'reader-control-details',
      nativeId: 'reader-control-native-direct-sheet',
      scheme: this.appScheme,
      surfaceWidth: this.geometry.directSheetLayoutFrame().shell.width,
      maxSurfaceHeight: this.geometry.directSheetHeight(), fillSurfaceHeight: true, scrollable: false,
      drainPendingClose: true,
      hasHeader: true, hostTransientToast: true,
      reduceMotion: this.currentFacts().geometry.reduceMotion,
      header: (): void => { this.nativeDirectSheetHeader(); },
      content: (): void => { this.nativeDirectSheetBody(); },
      onContentBoundsChange: (width: number, height: number): void => {
        if (Math.abs(this.nativeDirectSheetBodyWidth - width) > 0.5) this.nativeDirectSheetBodyWidth = width;
        if (Math.abs(this.nativeDirectSheetBodyHeight - height) > 0.5) this.nativeDirectSheetBodyHeight = height;
      },
      onRequestClose: (): void => {
        if (this.nativeDirectSheetRequested()) this.onIntent({ kind: 'requestBack' });
      },
      onClosed: (): void => {
        if (this.nativeDirectSheetRequested()) return;
        this.nativeDirectSheetMounted = false;
        this.nativeDirectSheetBodyWidth = 0;
        this.nativeDirectSheetBodyHeight = 0;
      },
    });
  }

  private currentFacts(): ReaderControlPanelFacts {
    return this.factDelivery.active() ?? this.panelFrame;
  }

  private currentDirectoryEntries(): LocalReadingTocEntry[] {
    return this.currentFacts().document.catalog.publication?.entriesAt(this.currentFacts().document.catalog.revision) ??
      this.currentFacts().document.catalog.defaultEntries;
  }

  private refreshDockPlacement(): void { this.motion.refreshDockPlacement(); }
  private onEditingWindowChanged(): void { this.motion.onEditingWindowChanged(); }

  private onControlSessionChanged(): void {
    this.motion.onControlSessionChanged();
    this.syncNativeDirectSheetMount();
    const target = readerControlTargetLocation(this.controlSession);
    if (target.level === 'hidden' || this.geometry.directSheetVisible()) {
      this.clearQuickOrModulePress();
    }
    const loc = readerControlContentLocation(this.controlSession);
    if (this.moreSheetMode !== '' && (loc.level !== 'secondary' || loc.module !== this.moreSheetMode)) {
      this.closeMoreSheet();
    }
  }

  aboutToAppear(): void {
    this.deliveredFrame = this.panelFrame;
    this.lastDismissRevision = this.panelFrame.geometry.temporary.dismissRevision;
    this.lastRetireRevision = this.panelFrame.geometry.temporary.retireRevision;
    this.syncNativeDirectSheetMount();
    this.motion.mount();
  }

  aboutToDisappear(): void {
    this.clearQuickOrModulePress();
    this.closeMoreSheet();
    this.finishMoreSheet(this.moreSheetGeneration);
    this.cachedMoreSheetPresentation = undefined;
    this.nativeDirectSheetMounted = false;
    this.topBarOwner.clearPress();
    this.motion.unmount();
  }

  private onPanelFrameChanged(): void {
    const previous = this.deliveredFrame;
    const next = this.panelFrame;
    this.deliveredFrame = next;
    if (next.geometry.temporary.layer !== '' || !next.geometry.inputEnabled || next.geometry.obscured) {
      this.clearQuickOrModulePress();
    }
    if (next.geometry.temporary.dismissRevision !== this.lastDismissRevision ||
      next.geometry.temporary.retireRevision !== this.lastRetireRevision) {
      const retired = next.geometry.temporary.retireRevision !== this.lastRetireRevision;
      this.lastDismissRevision = next.geometry.temporary.dismissRevision;
      this.lastRetireRevision = next.geometry.temporary.retireRevision;
      const target = readerMoreDismissTarget(this.moreSheetMode, this.moreEditorOpen, retired);
      if (target === 'editor') this.moreEditorDismissRevision += 1;
      if (target === 'sheet') this.closeMoreSheet();
      if (retired) this.motion.retireTemporaryInput();
    }
    if (previous === undefined || previous === next) return;
    this.factDelivery.deliver(previous, next, (event: ReaderControlFactWatch): void => {
      switch (event) {
        case 'placement': this.motion.refreshDockPlacement(); break;
        case 'launch': this.motion.onLaunchSampleChanged(); break;
        case 'runtimeInput': this.motion.onRuntimeEnabledChanged(); break;
        case 'openRevision': this.quickHome.syncProgressInput(); break;
        case 'temporaryLayer': this.motion.reportBackdropRegions(); break;
        case 'layout': this.motion.onLayoutChanged(); break;
        case 'bookmark': this.onPageBookmarkStatusChanged(); break;
        case 'brightness': this.quickHome.onBrightnessConfirmed(); break;
        case 'recovery': this.topBarOwner.recoveryIdentityChanged(); break;
      }
    });
  }

  private listSessionKey(): string {
    return `${this.currentFacts().document.source.id}:${this.currentFacts().document.bookTitle}:${this.currentFacts().geometry.openRevision}`;
  }

  private surfaceMaterial(role: ReaderSurfaceMaterialRole): ReaderCustomSurfacePaint {
    return readerCustomSurfacePaint(role, this.navigationPreferences);
  }

  private panelSurfacePaint(topOnlyCorners: boolean = false, direct: boolean = false): ReaderControlShellPaint {
    this.editingMetricsRevision;
    const scheme = this.appScheme;
    const preferences = this.navigationPreferences;
    const capabilities = readerHarmonyCapabilities();
    const densityBucket = readerSurfaceDensityBucket(readerWindowMetrics().densityPixels);
    const key = `${direct ? 1 : 0}|${scheme}:${preferences.override}:${preferences.renderMode}:${capabilities.materialLevel}:${densityBucket}:${topOnlyCorners ? 1 : 0}`;
    let paint = this.shellPaintCache.get(key);
    if (paint === undefined) {
      const frosted = resolveReaderCustomSurfacePaint('controlPanel', preferences, capabilities).frosted;
      const spec = readerSurfaceLayerSpec('controlPanel', scheme, frosted ? 'frosted' : 'solid');
      const layers = readerControlPanelLayerPaint(spec.scheme, frosted, densityBucket);
      const radius: number | OutlineRadiuses = topOnlyCorners
        ? { topLeft: TOK_RADIUS_XL, topRight: TOK_RADIUS_XL, bottomLeft: 0, bottomRight: 0 }
        : TOK_RADIUS_XL;
      const outerRadius: number | OutlineRadiuses = topOnlyCorners
        ? {
            topLeft: TOK_RADIUS_XL + spec.outlineWidth,
            topRight: TOK_RADIUS_XL + spec.outlineWidth,
            bottomLeft: 0,
            bottomRight: 0,
          }
        : TOK_RADIUS_XL + spec.outlineWidth;
      paint = {
        inner: new ReaderFrostedSurfaceModifier(frosted ? Color.Transparent : spec.fill,
          frosted ? readerFrostedPanelMaterial(spec.scheme) : undefined, undefined, radius, layers.innerClip,
          readerSurfaceShadowOptions(layers.innerShadow)),
        outer: new ReaderControlShellElevation(
          { width: spec.outlineWidth, color: spec.outline, radius: outerRadius, style: OutlineStyle.SOLID },
          readerSurfaceShadowOptions(layers.outerShadow), layers.outerClip),
      };
      this.shellPaintCache.set(key, paint);
    }
    return paint;
  }

  private scrimModifier(): ReaderModalScrimModifier {
    const key = `${this.appScheme}:${this.navigationPreferences.override}:${this.navigationPreferences.renderMode}`;
    if (this.cachedScrimModifier === undefined || this.cachedScrimKey !== key) {
      this.cachedScrimKey = key;
      this.cachedScrimModifier = new ReaderModalScrimModifier(
        this.navigationPreferences,
        this.appScheme,
        readerAppColor('app.scrim.warmModal', this.appScheme),
        false,
        true,
        true,
      );
    }
    return this.cachedScrimModifier;
  }

  private surfaceActive(direct: boolean): boolean {
    if (direct) return !this.motionPaint.directSheetClosing && this.motionPaint.visualVisibilityProgress > 0;
    return !this.geometry.directSheetVisible() &&
      (this.motionPaint.visualVisibilityProgress > 0 || this.motionPaint.visualHeldPointerId >= 0);
  }

  private clearQuickOrModulePress(): void {
    this.quickOrModulePointer = -1;
    if (this.quickOrModulePress.length > 0) this.quickOrModulePress = '';
  }

  private observeQuickOrModulePress(event: TouchEvent, key: string, enabled: boolean): void {
    if (this.quickOrModulePress.length > 0 && this.quickOrModulePress !== key) return;
    const next = readerPressPointer(event, this.quickOrModulePointer, enabled);
    if (next === this.quickOrModulePointer) return;
    this.quickOrModulePointer = next;
    readerAnimatePress(this.getUIContext(), this.currentFacts().geometry.reduceMotion, (): void => {
      this.quickOrModulePress = next < 0 ? '' : key;
    });
  }

  private onPageBookmarkStatusChanged(): void {
    const fill = this.currentFacts().document.bookmarks.pageStatus === 'bookmarked' ? 1 : 0;
    if (fill === this.pageBookmarkFill) return;
    if (!this.motion.mounted()) {
      this.pageBookmarkFill = fill;
      return;
    }
    const lifecycle = this.motion.mountGeneration();
    const finish = (): void => {
      if (!this.currentFacts().geometry.reduceMotion && fill === 1 && this.motion.mounted() &&
        this.motion.mountGeneration() === lifecycle && this.pageBookmarkFill === 1) {
        this.getUIContext().animateTo(readerMotionAnimateParam('reader.control.handle.snap', false), (): void => {
          this.pageBookmarkTuck = 1;
        });
      }
    };
    this.getUIContext().animateTo(
      this.currentFacts().geometry.reduceMotion
        ? readerMotionReducedFadeParam()
        : readerMotionAnimateParam(fill === 1 ? 'reader.bookmark.pill.add' : 'reader.bookmark.pill.remove', false, finish),
      (): void => {
        this.pageBookmarkFill = fill;
        this.pageBookmarkTuck = !this.currentFacts().geometry.reduceMotion && fill === 1 ? 1.025 : 1;
      },
    );
  }

  @Builder
  private controlTopBarLeading() { ReaderControlTopBarBack({ owner: this.topBarOwner }); }

  @Builder
  private controlTopBarTrailing() { ReaderControlTopBarActions({ owner: this.topBarOwner }); }

  @Builder
  private controlMoreMenu(presentationId: string) {
    ReaderBoundedSurface({
      specId: 'bookshelf-book-action',
      scheme: this.topBarOwner.effectiveScheme(),
      actions: (): void => { this.controlMoreSheetActions(presentationId); },
    });
  }

  @Builder
  private controlMoreSheetHeader() {
    ReaderBoundedSurfaceHeader({
      specId: 'bookshelf-book-action',
      title: '更多',
      scheme: this.topBarOwner.effectiveScheme(),
      showCloseButton: true,
      onClose: (): void => { this.topBarOwner.requestCloseMoreSheet(this.topBarPaint.presentationId); },
    });
  }

  @Builder
  private controlMoreSheetActions(presentationId: string) {
    Column() {
      ReaderActionMenuSurface({
        variant: 'grouped',
        actions: this.topBarOwner.readerMoreActions(),
        scheme: this.topBarOwner.effectiveScheme(),
        actionIdPrefix: 'reader-control-more-menu-item-',
        reduceMotion: this.currentFacts().geometry.reduceMotion,
        onAction: (id: string): void => { this.topBarOwner.performMoreAction(id, presentationId); },
      });
    }.width('100%').padding({
      left: resolveSheetSpec('bookshelf-book-action').horizontalInset,
      right: resolveSheetSpec('bookshelf-book-action').horizontalInset,
    });
  }

  private moreSheetPresentation(): ReaderMoreSheetPresentation {
    const generation = this.moreSheetGeneration;
    if (this.cachedMoreSheetPresentation === undefined || this.cachedMoreSheetPresentation.generation !== generation) {
      this.cachedMoreSheetPresentation = { generation, scene: this.createModuleScene(false, generation) };
    }
    return this.cachedMoreSheetPresentation;
  }

  @Builder
  private MoreDetailsModuleContent(scene: ReaderControlPanelModuleScene) {
    Column() {
      ReaderControlPanelModuleContent({
        scene: scene,
        launch: this.panelFrame.launch,
        moreSheetMode: true,
        editorDismissRevision: this.moreEditorDismissRevision,
      });
    }
      .width('100%')
      .height('100%')
      .padding({ left: 16, right: 16 })
  }

  private moreSheetBudget(): ReaderControlMoreSheetBudget {
    this.editingMetricsRevision;
    const spec = resolveSheetSpec('reader-control-details');
    const metrics = readerWindowMetrics();
    const scale = Math.max(1, this.currentFacts().geometry.fontScale);
    const headerHeight = spec.handleTop + spec.handleHeight + spec.handleBottom +
      Math.max(spec.titleHeight, Math.ceil(spec.titleLineHeight * scale)) + spec.titleBottom;
    return resolveReaderControlMoreSheetBudget(
      this.currentFacts().geometry.layout,
      metrics,
      headerHeight,
      spec.contentBottom,
    );
  }

  @Builder
  private moreDetailsHeader(generation: number) {
    ReaderBoundedSurfaceHeader({
      specId: 'reader-control-details',
      scheme: this.appScheme === 'night' ? 'night' : 'day',
      title: this.moreSheetMode === 'autoPage' ? '自动翻页设置' :
        this.moreSheetMode === 'appearance' ? '阅读样式' :
        this.moreSheetMode === 'settings' ? '阅读设置' : '朗读设置',
      showCloseButton: true,
      actionEnabled: this.moreSheetVisible,
      onClose: (): void => this.closeMoreSheet(generation),
    });
  }

  @Builder
  private MoreDetailsSheet(generation: number, scene: ReaderControlPanelModuleScene) {
    ReaderBottomSheet({
      visible: this.moreSheetVisible, drainPendingClose: true, hostTransientToast: true, specId: 'reader-control-details',
      scheme: this.appScheme,
      reduceMotion: this.currentFacts().geometry.reduceMotion,
      nativeId: `reader-control-${this.moreSheetMode === 'autoPage' ? 'auto-page' : this.moreSheetMode || 'tts'}-more-sheet`,
      surfaceWidth: this.moreSheetBudget().surfaceWidth,
      maxSurfaceHeight: this.moreSheetBudget().maxSurfaceHeight, fillSurfaceHeight: true, hasHeader: true, scrollable: false,
      header: (): void => { this.moreDetailsHeader(generation); },
      content: (): void => { this.MoreDetailsModuleContent(scene); },
      onContentBoundsChange: (width: number, height: number): void => {
        if (this.moreSheetMode === '') return;
        const netWidth = Math.max(0, width - 32);
        const netHeight = Math.max(0, height);
        if (Math.abs(netWidth - this.moreSheetNetWidth) > 0.5 ||
          Math.abs(netHeight - this.moreSheetNetHeight) > 0.5) {
          this.moreSheetNetWidth = netWidth;
          this.moreSheetNetHeight = netHeight;
        }
      },
      onRequestClose: (): void => this.closeMoreSheet(generation),
      onClosed: (): void => this.finishMoreSheet(generation),
    }).zIndex(5)
  }

  @Builder
  private PanelSurface($$: ReaderPanelSurfaceProps) {
    Stack() {
      Stack().width('100%').height('100%')
        .attributeModifier(this.panelSurfacePaint($$.direct && this.geometry.directSheetBottom() === 0, $$.direct).inner)
    }.id($$.direct ? 'reader-control-direct-sheet-shell' : 'reader-control-motion-shell')
      .width($$.frame.shell.width).height($$.frame.shell.height).position({ x: 0, y: $$.frame.shell.y })
      .borderRadius($$.direct && this.geometry.directSheetBottom() === 0
        ? { topLeft: TOK_RADIUS_XL, topRight: TOK_RADIUS_XL, bottomLeft: 0, bottomRight: 0 }
        : TOK_RADIUS_XL)
      .opacity($$.direct ? 1 : $$.frame.shell.opacity)
      .attributeModifier(this.panelSurfacePaint($$.direct && this.geometry.directSheetBottom() === 0, $$.direct).outer)
      .hitTestBehavior(HitTestMode.None)
  }

  @Builder
  private PanelHeader($$: ReaderPanelSurfaceProps) {
    Stack({ alignContent: Alignment.TopStart }) {
      ReaderControlHeaderChrome({ scene: $$.direct ? this.directSheetHeaderScene : this.headerScene })
    }.width($$.frame.header.width).height(Math.max(READER_CONTROL_HEADER_TOUCH_SIZE, $$.frame.header.height))
      .position({
      x: $$.frame.header.x,
      y: $$.frame.header.y - Math.max(0, (READER_CONTROL_HEADER_TOUCH_SIZE - $$.frame.header.height) / 2),
    })
      .opacity($$.direct && this.motion.contentLocation().module === 'replace' ? 1 : $$.frame.header.opacity)
      .accessibilityLevel(($$.direct && this.motion.contentLocation().module === 'replace' ? 1 : $$.frame.header.opacity) > 0
        ? 'auto' : 'no-hide-descendants')
      .hitTestBehavior(HitTestMode.Transparent).zIndex(2)
  }

  private grabberMoreModule(): 'autoPage' | 'tts' | 'appearance' | 'settings' | undefined {
    if (!this.currentFacts().geometry.fixedIsland || this.geometry.directSheetVisible()) return undefined;
    const location = this.motion.baseContentLocation();
    if (location.level !== 'secondary') return undefined;
    if (location.module === 'autoPage' || location.module === 'tts' ||
      location.module === 'appearance' || location.module === 'settings') {
      return location.module;
    }
    return undefined;
  }

  @Builder
  private Grip($$: ReaderPanelFrameProps) {
    if (this.grabberMoreModule() !== undefined) {
      Button({ type: ButtonType.Normal, stateEffect: false }) {
        Stack({ alignContent: Alignment.Top }) {
          Row().width(36).height(4).borderRadius(2).backgroundColor(readerAppColor('TOK_READ_HANDLE', this.appScheme))
            .margin({ top: 11 })
            .id('reader-control-island-grabber');
        }.width('100%').height('100%').hitTestBehavior(HitTestMode.None).accessibilityLevel('no-hide-descendants');
      }.width(Math.min(120, Math.max(44, $$.frame.shell.width * 0.4))).height(26).padding(0).backgroundColor(Color.Transparent)
        .position({ x: ($$.frame.shell.width - Math.min(120, Math.max(44, $$.frame.shell.width * 0.4))) / 2, y: $$.frame.shell.y })
        .responseRegion({ x: 0, y: -15, width: '100%', height: 44 })
        .zIndex(3)
        .accessibilityText('展开更多配置')
        .accessibilityLevel(this.motion.contentInputEnabled() ? 'auto' : 'no-hide-descendants')
        .hitTestBehavior(this.motion.contentInputEnabled() ? HitTestMode.Default : HitTestMode.None)
        .onClick(this.motion.controlActionHandler((): void => {
          const target = this.grabberMoreModule();
          if (target !== undefined && this.motion.contentInputEnabled()) this.openMoreSheet(target);
        }));
    } else {
      Row().width(36).height(4).borderRadius(2).backgroundColor(readerAppColor('TOK_READ_HANDLE', this.appScheme))
        .position({ x: ($$.frame.shell.width - 36) / 2, y: $$.frame.shell.y + 11 })
        .id('reader-control-island-grabber').zIndex(3).hitTestBehavior(HitTestMode.None).accessibilityLevel('no')
    }
  }

  @Builder
  private PanelContent($$: ReaderPanelSurfaceProps) {
    Stack({ alignContent: Alignment.TopStart }) {
      if ($$.direct) {
        this.controlContent($$)
      } else {
        Stack({ alignContent: Alignment.TopStart }) { this.controlContent($$) }
          .translate({
            x: this.geometry.directSheetVisible() ? 0 : this.motionPaint.moduleMotionX,
            y: this.geometry.directSheetVisible() ? 0 : this.motionPaint.moduleMotionY,
          })
          .opacity(this.geometry.directSheetVisible() ? 1 : this.motionPaint.moduleMotionOpacity)
      }
    }.width($$.frame.content.width).height($$.frame.content.height)
      .position({ x: $$.frame.content.x, y: $$.frame.content.y })
      .borderRadius(Math.max(0, TOK_RADIUS_XL - $$.frame.content.x)).clip(true)
      .id($$.direct ? 'reader-control-direct-sheet-content-clip' : $$.frame.progress >= 0.5
        ? 'reader-control-motion-full-content-clip' : 'reader-control-motion-content-clip')
      .opacity($$.direct ? 1 : $$.frame.content.opacity)
      .hitTestBehavior(this.surfaceActive($$.direct) && this.motion.contentInputEnabled() ? HitTestMode.Default : HitTestMode.None)
  }

  @Builder
  private ContentFill($$: ReaderContentFillProps) {
    Stack().id($$.full ? 'reader-control-full-content-surface' : 'reader-control-quick-content-surface')
      .width($$.full ? $$.frame.contentSurface.width : $$.frame.content.width)
      .height($$.full ? $$.frame.contentSurface.height : $$.frame.content.height)
      .position({ x: $$.full ? $$.frame.contentSurface.x : $$.frame.content.x, y: $$.full ? $$.frame.contentSurface.y : $$.frame.content.y })
      .attributeModifier(new ReaderPanelFrame(
        $$.full ? 'reader-full-fill' : 'reader-quick-fill',
        this.appScheme,
        false,
        undefined,
        undefined,
        this.surfaceMaterial('controlPanel').frosted,
      ))
      .opacity($$.full ? $$.frame.contentSurface.opacity : $$.frame.content.opacity)
      .enabled(false).hitTestBehavior(HitTestMode.None)
  }

  @Builder
  private Dock($$: ReaderPanelSurfaceProps) {
    Stack({ alignContent: Alignment.TopStart }) {
      this.PanelSurface($$)
      if (!$$.direct && this.motion.baseContentLocation().level === 'secondary') {
        if ($$.frame.progress < 0.5 && readerControlHasQuickContentSurface(this.motion.baseContentLocation().module)) {
          this.ContentFill({ frame: $$.frame, full: false })
        } else if ($$.frame.progress >= 0.5 && readerControlHasFullContentSurface(this.motion.baseContentLocation().module)) {
          this.ContentFill({ frame: $$.frame, full: true })
        }
      }
      this.PanelContent($$)
      this.PanelHeader($$)
      if (!$$.direct) {
        this.BaseDockControls($$)
      } else {
        Stack({ alignContent: Alignment.Bottom }) {
          ReaderTransientToast({
            priority: 20,
            bounded: true,
            bottomOffset: this.classicDirectSheetToastBottomOffset(),
          });
        }.width('100%').height('100%').hitTestBehavior(HitTestMode.Transparent).zIndex(5)
      }
    }.width($$.frame.shell.width)
      .height($$.direct ? this.geometry.directSheetHeight() : this.geometry.basePanelHeight())
      .id($$.direct ? 'reader-control-direct-sheet-host' : 'reader-control-motion-dock')
      .renderGroup(!this.surfaceMaterial('controlPanel').frosted && this.motionPaint.visibilityAnimating)
      .customProperty(
        'readerLayoutInvariant',
        typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD
          ? {
              role: 'modal-overlay',
              id: $$.direct ? 'reading-direct-sheet' : 'reading-controls',
              active: this.surfaceActive($$.direct),
              intercepts: this.surfaceActive($$.direct) && this.currentFacts().geometry.inputEnabled,
            } as LayoutInvariantTag
          : undefined,
      )
      .customProperty('readerLayoutDebugExcluded', !$$.direct && this.geometry.directSheetVisible())
      .translate({
        x: $$.direct ? this.motionPaint.directSheetTranslateX : 0,
        y: this.motionPaint.dockTranslateY + ($$.direct ? this.motionPaint.directSheetTranslateY : 0),
      })
      .opacity($$.direct ? this.motionPaint.directSheetOpacity : this.motionPaint.dockOpacity)
      .position({
        x: $$.direct ? this.geometry.directSheetLeft() : this.geometry.baseDockLeft(),
        y: $$.direct ? this.geometry.directSheetPresentedTop() : this.geometry.basePresentedDockTop(),
      })
      .onTouch((event: TouchEvent): void => {
        if ($$.direct) event.stopPropagation();
        this.motion.onDockPlacementTouch(event);
      })
      .accessibilityLevel(($$.direct ? this.surfaceActive(true) : !this.geometry.directSheetVisible()) ? 'auto' : 'no-hide-descendants')
      .hitTestBehavior(this.surfaceActive($$.direct) && this.currentFacts().geometry.inputEnabled
        ? ($$.direct ? HitTestMode.Default : HitTestMode.Transparent) : HitTestMode.None)
      .zIndex($$.direct ? 4 : 2)
  }

  @Builder
  private BaseDockControls($$: ReaderPanelFrameProps) {
    // HitTestMode.None on a carrier still lets its children participate in hit testing.
    if (readerControlActorVisible($$.frame.brightness.opacity)) {
      Stack({ alignContent: Alignment.TopStart }) { ReaderControlBrightnessRail({ quick: this.quickHome }) }
        .width($$.frame.brightness.width).height($$.frame.brightness.height)
        .position({ x: $$.frame.brightness.x, y: $$.frame.brightness.y })
        .clip(true)
        .opacity($$.frame.brightness.opacity)
        .hitTestBehavior(this.quickHome.brightnessInputEnabled() ? HitTestMode.Default : HitTestMode.BLOCK_DESCENDANTS)
        .customProperty(READER_LAYOUT_INPUT_SUBTREE_BLOCKED,
          READER_LAYOUT_DEBUG_BUILD ? !this.quickHome.brightnessInputEnabled() : undefined)
    }
    if (readerControlActorVisible($$.frame.navigation.opacity)) {
      Stack({ alignContent: Alignment.TopStart }) { this.moduleNavBar() }
        .width($$.frame.navigation.width).height($$.frame.navigation.height)
        .position({ x: $$.frame.navigation.x, y: $$.frame.navigation.y })
        .opacity($$.frame.navigation.opacity)
        .accessibilityLevel(this.motion.navigationInputEnabled() ? 'auto' : 'no-hide-descendants')
        .hitTestBehavior(this.motion.navigationInputEnabled() ? HitTestMode.Default : HitTestMode.BLOCK_DESCENDANTS)
        .customProperty(READER_LAYOUT_INPUT_SUBTREE_BLOCKED,
          READER_LAYOUT_DEBUG_BUILD ? !this.motion.navigationInputEnabled() : undefined)
    }
    this.Grip({ frame: $$.frame })
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      if (this.shouldMountNativeDirectSheet()) this.NativeDirectSheet();
      if (this.motionPaint.controlActorsRetained || this.motionPaint.controlPresented || this.currentFacts().launch.sample !== undefined) {
        ReaderControlTopBar({ owner: this.topBarOwner })
        this.Dock({ frame: this.geometry.baseLayoutFrame(), direct: false })
        if (!this.usesNativeDirectSheet() && this.geometry.directSheetVisible()) {
          ReaderControlPanelScrim({
            direct: true, opacity: this.motionPaint.directSheetScrimOpacity,
            modifier: this.scrimModifier(),
            dismiss: (): void => this.motion.collapseControl(),
          })
          this.Dock({ frame: this.geometry.directSheetLayoutFrame(), direct: true })
        }
      }
      if (this.moreSheetMode !== '') {
        ForEach([this.moreSheetPresentation()], (sheet: ReaderMoreSheetPresentation): void => {
          this.MoreDetailsSheet(sheet.generation, sheet.scene)
        }, (sheet: ReaderMoreSheetPresentation): string => String(sheet.generation))
      }
      if (this.topBarPaint.presentationId.length > 0) {
        ForEach([this.topBarPaint.presentationId], (id: string): void => {
          ReaderBottomSheet({
            visible: this.topBarPaint.visible,
            specId: 'bookshelf-book-action',
            surfaceWidth: resolveSheetSpec('bookshelf-book-action').maxWidth,
            scheme: this.appScheme === 'night' ? 'night' : 'day',
            reduceMotion: this.currentFacts().geometry.reduceMotion,
            nativeId: 'reader-control-more-menu',
            drainPendingClose: true,
            hostTransientToast: true,
            hasHeader: true,
            header: (): void => { this.controlMoreSheetHeader(); },
            content: (): void => { this.controlMoreMenu(id); },
            onRequestClose: (): void => { this.topBarOwner.requestCloseMoreSheet(id); },
            onClosed: (): void => { this.topBarOwner.finishMoreSheet(id); },
          })
        }, (id: string): string => id)
      }
    }.visibility(this.currentFacts().geometry.obscured ? Visibility.Hidden : Visibility.Visible)
      .width(this.currentFacts().geometry.layout.viewportWidth).height(this.currentFacts().geometry.layout.viewportHeight)
      .accessibilityLevel(this.motionPaint.controlPresented || this.currentFacts().launch.sample !== undefined ? 'auto' : 'no-hide-descendants')
      .hitTestBehavior(HitTestMode.Transparent)
      .onAreaChange((_previous: Area, current: Area): void => this.motion.panelAreaChanged(current))
  }

  @Builder
  private controlContent($$: ReaderPanelSurfaceProps) {
    Stack({ alignContent: Alignment.TopStart }) {
      if (!$$.direct && this.motion.baseContentLocation().level === 'home') {
        Scroll() { this.homeContent($$); }
          .id('reader-control-module-home')
          .width($$.frame.content.width).height($$.frame.content.height)
          .align(Alignment.TopStart)
          .edgeEffect(EdgeEffect.None)
          .onScrollStart((): void => this.clearQuickOrModulePress())
          .enableScrollInteraction(!readerControlExtentFits(this.quickHome.homeContentMinimumHeight(), $$.frame.content.height));
      } else {
        ReaderControlPanelModuleContent({
          scene: $$.direct ? this.directSheetModuleScene : this.moduleScene,
          launch: this.panelFrame.launch,
        });
      }
    }.id($$.direct ? 'reader-control-direct-sheet-content-host' : 'reader-control-content-host')
      .width($$.frame.content.width).height($$.frame.content.height);
  }

  @Builder
  private homeContent($$: ReaderPanelFrameProps) {
    Column({ space: READER_CONTROL_HOME_SECTION_GAP }) {
      ReaderControlQuickHomeActions({ quick: this.quickHome });
      this.chapterProgress();
      if (!this.currentFacts().geometry.layout.topBarVisible) ReaderControlShortWindowActions({ owner: this.topBarOwner });
    }.width($$.frame.content.width).alignItems(HorizontalAlign.Start);
  }

  @Builder
  private chapterProgress() {
    ReaderControlChapterProgressCard({
      appScheme: this.appScheme,
      frosted: this.surfaceMaterial('controlPanel').frosted,
      chapterTitle: this.currentFacts().document.chapterTitle,
      titleHeight: Math.min(this.quickHome.chapterTitleLaneHeight(), this.quickHome.chapterTitleHeight()),
      titleLaneHeight: this.quickHome.chapterTitleLaneHeight(),
      cardHeight: this.quickHome.homeChapterCardHeight(),
      totalChapters: this.currentFacts().document.totalChapters,
      readableChapterPosition: this.currentFacts().document.readableChapterPosition,
      inputEnabled: this.quickHome.progressInputEnabled(),
      previousEnabled: this.quickHome.canStepChapter(-1),
      nextEnabled: this.quickHome.canStepChapter(1),
      actionScope: this.motion.controlActionScope(),
      chapterActionsCurrent: (scope: string): boolean => this.motion.controlActionScope() === scope &&
        this.quickHome.progressInputEnabled(true) && !this.topBarOwner.menuVisible() &&
        this.currentFacts().geometry.temporary.layer === '',
      bookmarkLaneHeight: this.quickHome.bookmarkLaneHeight(),
      bookmarkWidth: this.quickHome.bookmarkPillWidth(),
      bookmarkHeight: this.quickHome.bookmarkPillHeight(),
      sliderEnabled: this.quickHome.progressSeekAvailable(),
      pageBookmarkStatus: this.currentFacts().document.bookmarks.pageStatus,
      pageBookmarkEnabled: this.currentFacts().document.bookmarks.pageEnabled,
      pageBookmarkState: resolveReaderControlPageBookmarkState(
        this.currentFacts().document.bookmarks.pageStatus,
        this.currentFacts().document.bookmarks.pageState,
      ),
      pageBookmarkCount: resolveReaderControlPageBookmarkCount(
        this.currentFacts().document.bookmarks.pageStatus,
        this.currentFacts().document.bookmarks.pageCount,
      ),
      quickOrModulePress: $quickOrModulePress,
      pageBookmarkFill: $pageBookmarkFill,
      pageBookmarkTuck: $pageBookmarkTuck,
      sessionFontScale: this.currentFacts().geometry.fontScale,
      reduceMotion: this.currentFacts().geometry.reduceMotion,
      progressPercent: this.quickHome.effectiveProgressPercent(),
      progressLabelWidth: this.quickHome.homeMetric('percentWidth', 26.23),
      progressLaneHeight: this.quickHome.progressLaneHeight(),
      progressInputRevision: this.quickHomePaint.progressInputRevision,
      onPreviousChapter: (): void => this.stepChapter(-1),
      onNextChapter: (): void => this.stepChapter(1),
      onBookmarkPress: (event: TouchEvent): void => this.observeQuickOrModulePress(
        event,
        'bookmark',
        this.currentFacts().document.bookmarks.pageEnabled && this.quickHome.progressInputEnabled(true),
      ),
      bookmarkClickHandler: (_scope: string): (() => void) => this.motion.controlActionHandler((): void => {
        if (this.currentFacts().document.bookmarks.pageEnabled && this.quickHome.progressInputEnabled()) {
          this.onIntent({ kind: 'togglePageBookmark' });
        }
      }),
      progressChangeHandler: (revision: number): ((value: number, mode: SliderChangeMode) => void) =>
        this.quickHome.progressChangeHandler(revision),
    });
  }

  private stepChapter(direction: number): void {
    if (!this.quickHome.progressInputEnabled() || !this.quickHome.canStepChapter(direction)) return;
    this.onIntent({ kind: 'inputActivity' });
    if (direction < 0) this.onIntent({ kind: 'previousChapter' });
    else this.onIntent({ kind: 'nextChapter' });
  }

  @Builder
  private moduleNavBar() {
    ReaderControlModuleNavigation({
      appScheme: this.appScheme,
      frosted: this.surfaceMaterial('controlPanel').frosted,
      activeModule: this.motion.activeNavigationModule(),
      navHeight: this.currentFacts().geometry.layout.contentBudget?.navigationHeightVp ?? READER_CONTROL_MOTION_NAVIGATION_HEIGHT,
      labelHeight: 15 * Math.max(1, this.currentFacts().geometry.fontScale),
      hasMeasuredProfile: true,
      ttsUnavailable: this.currentFacts().playback.speech.state.status === 'unavailable',
      reduceMotion: this.currentFacts().geometry.reduceMotion,
      actionEnabled: this.motion.navigationInputEnabled(),
      actionScope: this.motion.controlActionScope(),
      moduleClickHandler: (module: ReaderControlNavigationModule, _scope: string): (() => void) =>
        this.motion.controlActionHandler((): void => {
          if (this.motion.navigationInputEnabled()) void this.motion.activateModule(module);
        }),
    });
  }
}
