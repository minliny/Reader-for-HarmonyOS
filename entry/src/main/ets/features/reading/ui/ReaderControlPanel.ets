import { readerAnimatePress, readerPressPointer } from '../../../ui/foundation/ReaderPressMotion';
import type { ReaderControlTemporaryInputKind } from './ReaderControlSessionState';
import { ReaderEditingVisibility } from '../../../ui/layout/ReaderEditingVisibility';
import { READER_LAYOUT_DEBUG_BUILD } from '../../../ui/foundation/ReaderLayoutInvariantSignals';
import type { LayoutInvariantTag } from '../../../ui/layout/LayoutInvariantEvaluator';
import { type ReaderControlMeasuredProfile, type ReaderControlModuleFacts, type ReaderControlPreparedModuleProfile } from './ReaderControlMinimumMeasurement';
import { ReaderPanelFrame } from '../../../ui/surfaces/ReaderPanelFrame';
import { ReaderBottomSheet } from '../../../ui/surfaces/ReaderBottomSheet';
import { ReaderBoundedSurface } from '../../../ui/surfaces/ReaderBoundedSurface';
import { ReaderBoundedSurfaceHeader } from '../../../ui/surfaces/ReaderBoundedSurfaceHeader';
import { ReaderActionMenuSurface } from '../../../ui/surfaces/ReaderActionMenuSurface';
import { readerFloatingHudShadow, readerFrostedPanelMaterial, readerSurfaceElevation, resolveSheetSpec } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import type { ReaderNavigationPreferences, ReaderSurfaceMaterialDecision, ReaderSurfaceMaterialRole } from '../../../app/HarmonyCapabilityPolicy';
import { defaultNavigationPreferences, READER_NO_SHADOW, ReaderModalScrimModifier, readerSurfaceMaterialDecision } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { ReaderControlChapterProgressCard } from './ReaderControlChapterProgressCard';
import { ReaderControlModuleNavigation, type ReaderControlNavigationModule } from './ReaderControlModuleNavigation';
import { readerMotionAnimateParam, readerMotionReducedFadeParam } from '../../../ui/foundation/ReaderMotionPolicy';
import { readerMotionStandardCurve } from '../../../ui/foundation/MotionSpec';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { readerPaperActionIcon } from '../../../ui/foundation/ReaderActionIconResources';
import { type ReaderControlPlaybackProfileReader } from './ReaderControlPlaybackProfile';
import hilog from '@ohos.hilog';
import type { LocalReadingTocEntry } from '../application/LocalReadingFlowTypes';
import { type ReaderSessionMorphSourceKind } from './ReaderSessionMorphState';
import { TOK_BORDER_W, TOK_RADIUS_XL } from '../../../ui/foundation/ReaderTokens';
import { READER_CONTROL_HOME_SECTION_GAP } from './ReaderControlGeometry';
import { ReaderControlLayoutSnapshot, readerControlExtentFits, type ReaderControlModuleMeasurer, type ReaderControlContentModule } from './ReaderLayoutGeometry';

import curves from '@ohos.curves';
import type { ReaderControlPage } from './ReaderControlRouting';
import type { ReaderControlBackdropRect } from './ReaderControlBackdropTouch';
import { type ReaderControlLocation, type ReaderControlSessionState } from './ReaderControlSessionState';
import { readerControlHasFullContentSurface, readerControlHasQuickContentSurface, type ReaderControlMotionFrame } from './ReaderControlMotionGeometry';

import {
  createReaderControlFactDelivery, defaultReaderControlIntent, type ReaderControlFactWatch,
  type ReaderControlPanelFacts, type ReaderControlIntentHandler, type ReaderControlPanelFrame,
} from './ReaderControlPanelNativeContract';
import {
  ReaderControlHeaderChrome, ReaderControlHeaderAction, ReaderControlHeaderGrabCap, ReaderControlHeaderScene,
} from './ReaderControlHeaderChrome';
import type { ReaderControlHeaderPaintProfile } from './ReaderControlHeaderGeometry';
import type { UIContext } from '@ohos.arkui.UIContext';
import { ReaderControlTopBar, ReaderControlShortWindowActions, ReaderControlTopBarPaint, ReaderControlTopBarOwner,
  ReaderControlTopBarBack, ReaderControlTopBarActions,
  type ReaderControlTopBarView } from './ReaderControlTopBar';
import {
  ReaderControlQuickHomeActions, ReaderControlBrightnessRail, ReaderControlAccessibleBrightnessActions,
  ReaderControlQuickHomeOwner, ReaderControlQuickHomePaint,
} from './ReaderControlQuickHome';
import type { ReaderControlDocumentSnapshot, ReaderControlIntent, ReaderControlIntentResult } from './ReaderControlPanelNativeContract';
import { ReaderControlPanelMotionPaint, ReaderControlPanelRuntimeHost, type ReaderControlPanelRuntimeEnvironment } from './ReaderControlPanelRuntimeHost';
import { ReaderControlPanelMinimumHost, type ReaderControlPanelMinimumView } from './ReaderControlPanelMinimumHost';
import { ReaderControlPanelModuleContent, ReaderControlPanelSingleModule, ReaderControlPanelModuleScene } from './ReaderControlPanelModuleContent';


export type { ReaderControlPage } from './ReaderControlRouting';

@Component
export struct ReaderControlPanel {
  @ObjectLink @Watch('onPanelFrameChanged') panelFrame: ReaderControlPanelFrame;
  onIntent: ReaderControlIntentHandler = defaultReaderControlIntent;
  private deliveredFrame: ReaderControlPanelFrame | undefined = undefined;
  private readonly factDelivery = createReaderControlFactDelivery();
  private cachedScrimKey: string = '';
  private cachedScrimModifier: ReaderModalScrimModifier | undefined = undefined;
  private cachedFullFillScheme: string = '';
  private cachedFullFillFrame: ReaderPanelFrame | undefined = undefined;
  private cachedQuickFillScheme: string = '';
  private cachedQuickFillFrame: ReaderPanelFrame | undefined = undefined;

  @State private motionPaint: ReaderControlPanelMotionPaint = new ReaderControlPanelMotionPaint();
  private readonly motionEnvironment: ReaderControlPanelRuntimeEnvironment = {
    facts: (): ReaderControlPanelFacts => this.currentFacts(),
    paint: (): ReaderControlPanelMotionPaint => this.motionPaint,
    context: (): UIContext => this.getUIContext(),
    linkedSession: (): ReaderControlSessionState => this.controlSession,
    publishSession: (session: ReaderControlSessionState): void => { this.controlSession = session; },
    intent: (intent: ReaderControlIntent): ReaderControlIntentResult => this.onIntent(intent),
    hasIntent: (): boolean => this.onIntent !== defaultReaderControlIntent,
    environment: {
      editingOffset: (): number => this.editingOffsetY,
      setEditingOffset: (offset: number): void => { this.editingOffsetY = offset; },
      alignmentPreference: (): string => this.manualControlAlignment,
      foreground: (): boolean => this.gripForeground,
    },
    minimum: {
      layout: (): ReaderControlLayoutSnapshot => this.minimumHost.currentLayout(),
      baseLayout: (): ReaderControlLayoutSnapshot => this.minimumHost.baseLayout(),
      directSheetLayout: (): ReaderControlLayoutSnapshot => this.minimumHost.directSheetLayout(),
      hasBasePresentation: (): boolean => this.minimumHost.hasBasePresentation(),
      currentIdentity: (): string => this.minimumHost.currentMinimumIdentity(),
      committedIdentity: (): string => this.minimumHost.committedMinimumIdentity(),
      presentationAvailable: (): boolean => this.minimumHost.minimumPresentationAvailable(),
      inputReady: (): boolean => this.minimumHost.minimumInputReady(),
      availabilityChanged: (): void => this.minimumHost.onMinimumAvailabilityChanged(),
      publishPlaybackProfile: (): void => this.minimumHost.publishSelectedPlaybackProfile(),
      registerFonts: (): void => this.minimumHost.registerFonts(),
      warmFonts: (): void => this.minimumHost.prepareFonts(),
      retire: (): void => this.minimumHost.retireFontsAndMeasurers(),
      retireDirectSheetReceipt: (): void => this.minimumHost.retireDirectSheetReceipt(),
      prewarmIslandModule: (module: 'autoPage' | 'tts' | 'appearance' | 'settings'): boolean =>
        this.minimumHost.prewarmIslandModule(module),
      isModuleMounted: (module: string): boolean => this.isIslandSlotMounted(module),
      onBaseModuleVisible: (module: string): void => this.ensureIslandSlotMounted(module),
    },
    quickHome: {
      holdsPlacement: (): boolean => this.quickHome.holdingPlacement(),
      syncProgress: (): void => this.quickHome.syncProgressInput(),
      invalidateProgress: (): void => this.quickHome.invalidateProgressInput(),
      cancelBrightness: (): void => this.quickHome.cancelBrightnessDrag(),
      retirePress: (): void => { this.quickOrModulePress = ''; this.quickOrModulePointer = -1; },
      admitInitialBookmark: (): void => {
        this.pageBookmarkFill = this.currentFacts().document.bookmarks.pageStatus === 'bookmarked' ? 1 : 0;
      },
      canStepChapter: (direction: number): boolean => this.quickHome.canStepChapter(direction),
    },
    topBar: {
      menuVisible: (): boolean => this.topBarOwner.menuVisible(),
      dismiss: (): void => this.topBarOwner.dismissMoreMenu(),
      rectangle: (): ReaderControlBackdropRect => this.topBarOwner.topBarRect(),
      retireTrace: (): void => this.topBarOwner.retireMenuTrace(),
    },
  };
  private readonly motion = new ReaderControlPanelRuntimeHost(this.motionEnvironment);

  private readonly minimumView: ReaderControlPanelMinimumView = {
    facts: (): ReaderControlPanelFacts => this.currentFacts(), uiContext: (): UIContext => this.getUIContext(),
    mounted: (): boolean => this.motion.mounted(), mountGeneration: (): number => this.motion.mountGeneration(),
    semanticSession: (): ReaderControlSessionState => this.controlSession,
    contentLocation: (): ReaderControlLocation => this.motion.contentLocation(),
    currentDirectoryEntries: (): LocalReadingTocEntry[] => this.currentDirectoryEntries(),
    directSheetClosing: (): boolean => this.motionPaint.directSheetClosing,
    contentMotionProgress: (): number => this.motionPaint.contentMotionProgress,
    bookmarkPillHeight: (): number => this.quickHome.bookmarkPillHeight(),
    currentOwnerScope: (): string => this.motion.currentMoreMenuOwnerScope(),
    captureControlGuard: (): (() => boolean) => this.motion.controlCallbackGuard(),
    onIntent: (intent: ReaderControlIntent): ReaderControlIntentResult => this.onIntent(intent),
    admitVisibleLocation: (location: ReaderControlLocation): void => this.motion.admitVisibleLocation(location),
    layoutChanged: (): void => this.motion.onLayoutChanged(),
    retireTemporaryInput: (): void => this.motion.retireTemporaryInput(),
    brightnessDragInvalid: (): boolean => this.quickHome.brightnessDragInvalid(),
    cancelBrightnessDrag: (): void => this.quickHome.cancelBrightnessDrag(),
    syncProgressInput: (): void => this.quickHome.syncProgressInput(),
    refreshLaunchSample: (): void => this.motion.onLaunchSampleChanged(),
    confirmLaunchSourceReady: (): void => this.motion.confirmLaunchSourceReady(),
  };
  private readonly minimumHost = new ReaderControlPanelMinimumHost(this.minimumView);

  private readonly moduleScene = new ReaderControlPanelModuleScene(
    (): ReaderControlPanelFacts => this.currentFacts(),
    (): ReaderControlIntentHandler => this.onIntent,
    {
      location: (): ReaderControlLocation => this.motion.baseContentLocation(),
      frame: (): ReaderControlMotionFrame => this.motion.baseLayoutFrame(),
      expanded: (): boolean => this.minimumHost.baseLayout().isExpanded(),
      width: (): number => this.motion.baseLayoutFrame().content.width,
      height: (): number => this.motion.baseContentEditingHeight(),
      progress: (): number => this.motion.baseLayoutFrame().progress,
      endpointHeight: (full: boolean): number => this.motion.baseContentEndpointHeight(full),
    },
    {
      identity: (): string => this.minimumHost.baseMinimumIdentity(),
      key: (): string => this.minimumHost.baseMinimumKey(),
      prepared: (): ReaderControlPreparedModuleProfile | undefined => this.minimumHost.basePreparedMinimum(),
      bind: (module: ReaderControlContentModule, identity: string, measurer: ReaderControlModuleMeasurer | undefined,
        profileReader?: ReaderControlPlaybackProfileReader): void =>
        this.minimumHost.bindModuleMinimum(module, identity, measurer, profileReader),
      factsChanged: (identity: string, facts: ReaderControlModuleFacts): void => this.minimumHost.onModuleMinimumFactsChanged(identity, facts),
    },
    {
      active: (module: string): boolean => !this.motion.directSheetVisible() && this.motion.secondaryModuleInputEnabled(module),
      editorCurrent: (module: 'search' | 'directory' | 'tts'): boolean => !this.motion.directSheetVisible() && this.motion.moduleEditorInputEnabled(module),
      temporaryLayer: (module: string): ((active: boolean, kind?: ReaderControlTemporaryInputKind, endEditing?: () => void | Promise<void>) => void) => this.motion.moduleTemporaryLayerHandler(module),
      editingHost: (): ReaderEditingVisibility => this.motion.editingVisibility(),
      listSessionKey: (): string => this.listSessionKey(),
      canStepChapter: (delta: number): boolean => this.quickHome.canStepChapter(delta),
      requestHome: (): void => this.motion.requestPage('home', 'module-back'),
      directoryTab: (tab: string): void => this.motion.requestDirectoryTab(tab),
      expandReplace: (): void => this.motion.expandReplace(),
      fontReorder: (active: boolean): void => this.motion.setAppearanceFontReorderActivity(active),
      mounted: (): boolean => this.motion.mounted(),
      visualEpoch: (): number => this.motion.visualState().epoch,
    },
    {
      visible: (kind: ReaderSessionMorphSourceKind): void => this.motion.onLaunchSourceVisible(kind),
      measured: (kind: ReaderSessionMorphSourceKind, left: number, top: number, width: number, height: number): void =>
        this.motion.reportSessionMorphSource(kind, left, top, width, height),
    },
  );

  private readonly autoPageScene = this.createIslandModuleScene('autoPage');
  private readonly ttsScene = this.createIslandModuleScene('tts');
  private readonly appearanceScene = this.createIslandModuleScene('appearance');
  private readonly settingsScene = this.createIslandModuleScene('settings');
  private readonly moreAutoPageScene = this.createMoreSheetModuleScene('autoPage');
  private readonly moreTtsScene = this.createMoreSheetModuleScene('tts');
  private readonly moreAppearanceScene = this.createMoreSheetModuleScene('appearance');
  private readonly moreSettingsScene = this.createMoreSheetModuleScene('settings');

  private createMoreSheetSceneFor(module: string): ReaderControlPanelModuleScene {
    if (module === 'autoPage') return this.moreAutoPageScene;
    if (module === 'tts') return this.moreTtsScene;
    if (module === 'appearance') return this.moreAppearanceScene;
    return this.moreSettingsScene;
  }

  private createMoreSheetModuleScene(module: 'autoPage' | 'tts' | 'appearance' | 'settings'): ReaderControlPanelModuleScene {
    return new ReaderControlPanelModuleScene(
      (): ReaderControlPanelFacts => this.currentFacts(),
      (): ReaderControlIntentHandler => this.onIntent,
      {
        location: (): ReaderControlLocation => ({ level: 'secondary', module, directoryTab: 'directory', form: 'full' }),
        frame: (): ReaderControlMotionFrame => this.motion.baseLayoutFrame(),
        expanded: (): boolean => this.minimumHost.baseLayout().isExpanded(),
        width: (): number => this.moreSheetSurfaceWidth(),
        height: (): number => this.moreSheetMaxHeight(),
        progress: (): number => 1,
        endpointHeight: (_full: boolean): number => this.moreSheetMaxHeight(),
      },
      {
        identity: (): string => this.minimumHost.basePreparedMinimumFor(module)?.identity ?? this.minimumHost.baseMinimumIdentity(),
        key: (): string => this.minimumHost.basePreparedMinimumFor(module)?.key ?? this.minimumHost.baseMinimumKey(),
        prepared: (): ReaderControlPreparedModuleProfile | undefined => this.minimumHost.basePreparedMinimumFor(module),
        bind: (_boundModule: ReaderControlContentModule, _identity: string, _measurer: ReaderControlModuleMeasurer | undefined,
          _profileReader?: ReaderControlPlaybackProfileReader): void => {},
        factsChanged: (_identity: string, _facts: ReaderControlModuleFacts): void => {},
      },
      {
        active: (target: string): boolean => !this.motion.directSheetVisible() && !this.currentFacts().geometry.obscured &&
          this.moreSheetVisible && this.moreSheetModule === module && target === module,
        editorCurrent: (target: 'search' | 'directory' | 'tts'): boolean => !this.motion.directSheetVisible() &&
          target === 'tts' && this.moreSheetVisible && this.moreSheetModule === 'tts',
        temporaryLayer: (_target: string): ((active: boolean, kind?: ReaderControlTemporaryInputKind, endEditing?: () => void | Promise<void>) => void) =>
          (_active: boolean): void => {},
        editingHost: (): ReaderEditingVisibility => this.motion.editingVisibility(),
        listSessionKey: (): string => this.listSessionKey(),
        canStepChapter: (delta: number): boolean => this.quickHome.canStepChapter(delta),
        requestHome: (): void => this.dismissModuleMoreSheet(),
        directoryTab: (tab: string): void => this.motion.requestDirectoryTab(tab),
        expandReplace: (): void => this.motion.expandReplace(),
        fontReorder: (active: boolean): void => this.motion.setAppearanceFontReorderActivity(active),
        mounted: (): boolean => this.motion.mounted(),
        visualEpoch: (): number => this.motion.visualState().epoch,
        openMore: (): void => {},
      },
      {
        visible: (): void => {},
        measured: (): void => {},
      },
    );
  }

  private createIslandModuleScene(module: 'autoPage' | 'tts' | 'appearance' | 'settings'): ReaderControlPanelModuleScene {
    return new ReaderControlPanelModuleScene(
      (): ReaderControlPanelFacts => this.currentFacts(),
      (): ReaderControlIntentHandler => this.onIntent,
      {
        location: (): ReaderControlLocation => {
          const current = this.motion.baseContentLocation();
          return current.level === 'secondary' && current.module === module ? current :
            { level: 'secondary', module, directoryTab: 'directory', form: 'quick' };
        },
        frame: (): ReaderControlMotionFrame => this.motion.baseLayoutFrame(),
        expanded: (): boolean => this.minimumHost.baseLayout().isExpanded(),
        width: (): number => this.motion.baseLayoutFrame().content.width,
        height: (): number => this.motion.baseContentEditingHeight(),
        progress: (): number => this.motion.baseLayoutFrame().progress,
        endpointHeight: (full: boolean): number => this.motion.baseContentEndpointHeight(full),
      },
      {
        identity: (): string => this.minimumHost.basePreparedMinimumFor(module)?.identity ?? this.minimumHost.baseMinimumIdentity(),
        key: (): string => this.minimumHost.basePreparedMinimumFor(module)?.key ?? this.minimumHost.baseMinimumKey(),
        prepared: (): ReaderControlPreparedModuleProfile | undefined => this.minimumHost.basePreparedMinimumFor(module),
        bind: (boundModule: ReaderControlContentModule, identity: string, measurer: ReaderControlModuleMeasurer | undefined,
          profileReader?: ReaderControlPlaybackProfileReader): void =>
          this.minimumHost.bindModuleMinimum(boundModule, identity, measurer, profileReader),
        factsChanged: (identity: string, facts: ReaderControlModuleFacts): void => this.minimumHost.onModuleMinimumFactsChanged(identity, facts),
      },
      {
        active: (target: string): boolean => !this.motion.directSheetVisible() &&
          this.isBaseIslandModule(module) && this.motion.secondaryModuleInputEnabled(target),
        editorCurrent: (target: 'search' | 'directory' | 'tts'): boolean => !this.motion.directSheetVisible() &&
          this.isBaseIslandModule(module) && this.motion.moduleEditorInputEnabled(target),
        temporaryLayer: (target: string): ((active: boolean, kind?: ReaderControlTemporaryInputKind, endEditing?: () => void | Promise<void>) => void) =>
          this.motion.moduleTemporaryLayerHandler(target),
        editingHost: (): ReaderEditingVisibility => this.motion.editingVisibility(),
        listSessionKey: (): string => this.listSessionKey(),
        canStepChapter: (delta: number): boolean => this.quickHome.canStepChapter(delta),
        requestHome: (): void => this.motion.requestPage('home', 'module-back'),
        directoryTab: (tab: string): void => this.motion.requestDirectoryTab(tab),
        expandReplace: (): void => this.motion.expandReplace(),
        fontReorder: (active: boolean): void => this.motion.setAppearanceFontReorderActivity(active),
        mounted: (): boolean => this.motion.mounted(),
        visualEpoch: (): number => this.motion.visualState().epoch,
        openMore: (target: 'autoPage' | 'tts' | 'appearance' | 'settings'): void => { this.openModuleMoreSheet(target); },
      },
      {
        visible: (kind: ReaderSessionMorphSourceKind): void => this.motion.onLaunchSourceVisible(kind),
        measured: (kind: ReaderSessionMorphSourceKind, left: number, top: number, width: number, height: number): void =>
          this.motion.reportSessionMorphSource(kind, left, top, width, height),
      },
    );
  }

  private readonly directSheetModuleScene = new ReaderControlPanelModuleScene(
    (): ReaderControlPanelFacts => this.currentFacts(),
    (): ReaderControlIntentHandler => this.onIntent,
    {
      location: (): ReaderControlLocation => this.motion.contentLocation(),
      frame: (): ReaderControlMotionFrame => this.motion.directSheetLayoutFrame(),
      expanded: (): boolean => this.minimumHost.directSheetLayout().isExpanded(),
      width: (): number => this.motion.directSheetLayoutFrame().content.width,
      height: (): number => this.motion.directSheetContentEditingHeight(),
      progress: (): number => 1,
      endpointHeight: (_full: boolean): number => this.motion.directSheetContentEndpointHeight(),
    },
    {
      identity: (): string => this.minimumHost.currentMinimumIdentity(),
      key: (): string => this.minimumHost.currentMinimumKey(),
      prepared: (): ReaderControlPreparedModuleProfile | undefined => this.minimumHost.preparedMinimum(),
      bind: (module: ReaderControlContentModule, identity: string, measurer: ReaderControlModuleMeasurer | undefined,
        profileReader?: ReaderControlPlaybackProfileReader): void =>
        this.minimumHost.bindModuleMinimum(module, identity, measurer, profileReader),
      factsChanged: (identity: string, facts: ReaderControlModuleFacts): void => this.minimumHost.onModuleMinimumFactsChanged(identity, facts),
    },
    {
      active: (module: string): boolean => this.motion.directSheetVisible() && this.motion.secondaryModuleInputEnabled(module),
      editorCurrent: (module: 'search' | 'directory' | 'tts'): boolean => this.motion.directSheetVisible() && this.motion.moduleEditorInputEnabled(module),
      temporaryLayer: (module: string): ((active: boolean, kind?: ReaderControlTemporaryInputKind, endEditing?: () => void | Promise<void>) => void) => this.motion.moduleTemporaryLayerHandler(module),
      editingHost: (): ReaderEditingVisibility => this.motion.editingVisibility(),
      listSessionKey: (): string => this.listSessionKey(),
      canStepChapter: (delta: number): boolean => this.quickHome.canStepChapter(delta),
      requestHome: (): void => this.motion.requestPage('home', 'module-back'),
      directoryTab: (tab: string): void => this.motion.requestDirectoryTab(tab),
      expandReplace: (): void => this.motion.expandReplace(),
      fontReorder: (active: boolean): void => this.motion.setAppearanceFontReorderActivity(active),
      mounted: (): boolean => this.motion.mounted(),
      visualEpoch: (): number => this.motion.visualState().epoch,
    },
    {
      visible: (kind: ReaderSessionMorphSourceKind): void => this.motion.onLaunchSourceVisible(kind),
      measured: (kind: ReaderSessionMorphSourceKind, left: number, top: number, width: number, height: number): void =>
        this.motion.reportSessionMorphSource(kind, left, top, width, height),
    },
  );

  @State private topBarPaint: ReaderControlTopBarPaint = new ReaderControlTopBarPaint();
  @State private quickHomePaint: ReaderControlQuickHomePaint = new ReaderControlQuickHomePaint();

  private readonly topBarView: ReaderControlTopBarView = {
    paint: (): ReaderControlTopBarPaint => this.topBarPaint,
    facts: (): ReaderControlPanelFacts => this.currentFacts(),
    layout: (): ReaderControlLayoutSnapshot => this.minimumHost.baseLayout(),
    frame: (): ReaderControlMotionFrame => this.motion.baseLayoutFrame(),
    visualSession: (): ReaderControlSessionState => this.motion.visualState(),
    runtimeMounted: (): boolean => this.motion.mounted(), scheme: (): string => this.appScheme,
    buildLeading: (): void => { this.controlTopBarLeading(); },
    buildTrailing: (): void => { this.controlTopBarTrailing(); },
    uiContext: (): UIContext => this.getUIContext(),
    popupMaterial: (): ReaderSurfaceMaterialDecision => this.surfaceMaterial('popoverMenu'),
    directSheetVisible: (): boolean => this.motion.directSheetVisible(),
    shortHomeContentInput: (): boolean => !this.motion.directSheetVisible() && this.motion.baseContentLocation().level === 'home' && this.motion.contentInputEnabled(),
    currentOwnerScope: (): string => this.motion.currentMoreMenuOwnerScope(),
    topBarTranslateY: (): number => this.motionPaint.topBarTranslateY,
    topBarOpacity: (): number => this.motionPaint.topBarOpacity,
    topBarPresented: (): boolean => this.motionPaint.visualVisibilityProgress > 0,
    topBarAnimating: (): boolean => this.motionPaint.visibilityAnimating,
    topBarBlurEnabled: (): boolean => true,
    guardAction: (action: () => void): (() => void) => this.motion.controlActionHandler(action),
    onIntent: (intent: ReaderControlIntent): ReaderControlIntentResult => this.onIntent(intent),
    syncProgressInput: (): void => this.quickHome.syncProgressInput(),
    refreshDockPlacement: (): void => this.motion.refreshDockPlacement(),
    reportBackdropRegions: (): void => this.motion.reportBackdropRegions(true),
  };
  private readonly topBarOwner = new ReaderControlTopBarOwner(this.topBarView);

  private readonly quickHome = new ReaderControlQuickHomeOwner({
    paint: (): ReaderControlQuickHomePaint => this.quickHomePaint,
    geometry: {
      layout: (): ReaderControlLayoutSnapshot => this.minimumHost.baseLayout(),
      frame: (): ReaderControlMotionFrame => this.motion.baseLayoutFrame(),
      profile: (): ReaderControlMeasuredProfile | undefined => this.minimumHost.baseSelectedMinimumProfile(),
      scheme: (): string => this.appScheme, reducedMotion: (): boolean => this.currentFacts().geometry.reduceMotion,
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
      lifecycle: (): number => this.motion.mountGeneration(), runtimeTicket: (): number => this.motion.inputTicket(),
      temporaryLayer: (): ReaderControlTemporaryInputKind => this.currentFacts().geometry.temporary.layer,
      minimumIdentity: (): string => this.currentFacts().geometry.minimum.identity,
      minimumInputReady: (): boolean => this.minimumHost.minimumInputReady(), mounted: (): boolean => this.motion.mounted(),
      canUseContent: (): boolean => !this.motion.directSheetVisible() && this.motion.contentInputEnabled(), menuVisible: (): boolean => this.topBarOwner.menuVisible(),
      pressed: (): string => this.quickOrModulePress, location: (): ReaderControlLocation => this.motion.baseContentLocation(),
    },
    effects: {
      uiContext: (): UIContext => this.getUIContext(),
      observePress: (event: TouchEvent, action: string, enabled: boolean): void => this.observeQuickOrModulePress(event, action, enabled),
      captureAction: (): (() => boolean) => this.motion.controlCallbackGuard(),
      placementChanged: (): void => this.motion.refreshDockPlacement(),
      buildBrightnessActions: (): void => { this.controlBrightnessAccessibility(); },
      navigateDirectory: (): void => this.motion.requestPage('moduleDirectory'),
      navigateSearch: (): void => this.motion.promoteSearch(),
      intent: (intent: ReaderControlIntent): ReaderControlIntentResult => this.onIntent(intent),
    },
  });

  private readonly headerScene = new ReaderControlHeaderScene({
    layout: (): ReaderControlLayoutSnapshot => this.minimumHost.baseLayout(),
    frame: (): ReaderControlMotionFrame => this.motion.baseLayoutFrame(),
    location: (): ReaderControlLocation => this.motion.baseContentLocation(),
    headerPaint: (): ReaderControlHeaderPaintProfile | undefined => this.minimumHost.baseSelectedMinimumProfile()?.headerPaint,
    scheme: (): string => this.appScheme,
    frostedInner: (): boolean => this.surfaceMaterial('controlPanel').frosted,
    fixedIsland: (): boolean => this.currentFacts().geometry.fixedIsland,
    surfaceHeight: (): number => this.motion.basePanelHeight(), directSheetVisible: (): boolean => false,
    directSheetClosing: (): boolean => false,
    actionInputEnabled: (): boolean => !this.motion.directSheetVisible() && this.motion.controlActionInputEnabled(),
  }, {
    guard: (action: () => void): (() => void) => this.motion.controlActionHandler(action),
    collapse: (): void => this.motion.collapseControl(),
    grabTouch: (): ((event: TouchEvent) => void) => this.motion.controlTouchHandler(),
  });

  private readonly directSheetHeaderScene = new ReaderControlHeaderScene({
    layout: (): ReaderControlLayoutSnapshot => this.minimumHost.directSheetLayout(),
    frame: (): ReaderControlMotionFrame => this.motion.directSheetLayoutFrame(),
    location: (): ReaderControlLocation => this.motion.contentLocation(),
    headerPaint: (): ReaderControlHeaderPaintProfile | undefined => this.minimumHost.selectedMinimumProfile()?.headerPaint,
    scheme: (): string => this.appScheme,
    frostedInner: (): boolean => false,
    fixedIsland: (): boolean => this.currentFacts().geometry.fixedIsland,
    surfaceHeight: (): number => this.motion.directSheetHeight(), directSheetVisible: (): boolean => this.motion.directSheetVisible(),
    directSheetClosing: (): boolean => this.motionPaint.directSheetClosing,
    actionInputEnabled: (): boolean => this.motion.controlActionInputEnabled(),
  }, {
    guard: (action: () => void): (() => void) => this.motion.controlActionHandler(action),
    collapse: (): void => this.motion.collapseControl(),
    grabTouch: (): ((event: TouchEvent) => void) => this.motion.controlTouchHandler(),
  });

  @Builder
  private controlTopBarLeading() { ReaderControlTopBarBack({ owner: this.topBarOwner }); }

  @Builder
  private controlTopBarTrailing() { ReaderControlTopBarActions({ owner: this.topBarOwner }); }

  @Builder
  private controlMoreMenu(presentationId: string) {
    ReaderBoundedSurface({
      specId: 'bookshelf-book-action',
      scheme: this.topBarOwner.effectiveScheme(),
      header: (): void => { this.controlMoreSheetHeader(); },
      actions: (): void => { this.controlMoreSheetActions(presentationId); },
    });
  }

  @Builder
  private controlMoreSheetHeader() {
    ReaderBoundedSurfaceHeader({
      specId: 'bookshelf-book-action',
      title: '更多',
      scheme: this.topBarOwner.effectiveScheme(),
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

  @Builder
  private controlBrightnessAccessibility() { ReaderControlAccessibleBrightnessActions({ quick: this.quickHome }); }

  private currentFacts(): ReaderControlPanelFacts {
    return this.factDelivery.active() ?? this.panelFrame;
  }

  private onPanelFrameChanged(): void {
    const previous = this.deliveredFrame;
    const next = this.panelFrame;
    this.deliveredFrame = next;
    if (previous === undefined || previous === next) return;
    if (previous.document.source.id !== next.document.source.id ||
      previous.document.bookTitle !== next.document.bookTitle) {
      this.resetMountedIslandSlots();
      this.dismissModuleMoreSheet();
    } else if (previous.geometry.openRevision !== next.geometry.openRevision ||
      previous.geometry.temporary.dismissRevision !== next.geometry.temporary.dismissRevision ||
      previous.geometry.temporary.retireRevision !== next.geometry.temporary.retireRevision) {
      this.dismissModuleMoreSheet();
    }
    this.factDelivery.deliver(previous, next, (event: ReaderControlFactWatch): void => {
      switch (event) {
        case 'placement': this.motion.refreshDockPlacement(); break;
        case 'launch': this.motion.onLaunchSampleChanged(); break;
        case 'runtimeInput': this.motion.onRuntimeEnabledChanged(); break;
        case 'openRevision': this.quickHome.syncProgressInput(); break;
        case 'minimumIdentity': this.minimumHost.onMinimumIdentityChanged(); break;
        case 'minimumCommit': this.minimumHost.onCommittedMinimumIdentityChanged(); break;
        case 'measure': this.minimumHost.publishMinimumMeasurer(); break;
        case 'minimumMetrics': this.minimumHost.onMinimumMetricsChanged(); break;
        case 'receipt': this.minimumHost.onPresentationReceiptChanged(); break;
        case 'playbackMinimum': this.minimumHost.publishSelectedPlaybackProfile(); break;
        case 'minimumAvailability': this.minimumHost.onMinimumAvailabilityChanged(); break;
        case 'temporaryLayer': this.motion.onTemporaryLayerActivityChanged(); break;
        case 'minimumFacts': this.minimumHost.onMinimumFactsPropsChanged(); break;
        case 'layout': this.motion.onLayoutChanged(); break;
        case 'bookmark': this.onPageBookmarkStatusChanged(); break;
        case 'progress': this.quickHome.onProgressDocumentChanged(); break;
        case 'brightness': this.quickHome.onBrightnessConfirmed(); break;
        case 'recovery': this.topBarOwner.recoveryIdentityChanged(); break;
      }
    });
  }

  @StorageLink('readerControlAlignment') @Watch('refreshDockPlacement')
  private manualControlAlignment: string = 'center';
  @StorageLink('readerAppForeground') @Watch('refreshDockPlacement')
  private gripForeground: boolean = true;
  @StorageLink('readerWindowMetricsRevision') @Watch('onEditingWindowChanged') private editingMetricsRevision: number = 0;
  @State @Watch('onEditingOffsetChanged') private editingOffsetY: number = 0;
  private refreshDockPlacement(): void { this.motion.refreshDockPlacement(); }
  private onEditingWindowChanged(): void { this.motion.onEditingWindowChanged(); }
  private onEditingOffsetChanged(): void { this.motion.onEditingOffsetChanged(); }
  @StorageLink('readerAppScheme') private appScheme: string = 'day';
  @StorageLink('readerSystemScheme') private systemScheme: string = 'day';
  @StorageProp('readerNavigationAppearancePreferences') private navigationPreferences: ReaderNavigationPreferences =
    defaultNavigationPreferences();
  @Link @Watch('onControlSessionChanged') controlSession: ReaderControlSessionState;
  private currentDirectoryEntries(): LocalReadingTocEntry[] {
    return this.currentFacts().document.catalog.publication?.entriesAt(this.currentFacts().document.catalog.revision) ?? this.currentFacts().document.catalog.defaultEntries;
  }
  @State private pageBookmarkFill: number = 0;
  @State private pageBookmarkTuck: number = 1;
  @State private mountedAutoPage: boolean = false;
  @State private mountedTts: boolean = false;
  @State private mountedAppearance: boolean = false;
  @State private mountedSettings: boolean = false;
  @State private moreSheetModule: 'autoPage' | 'tts' | 'appearance' | 'settings' | '' = '';
  @State private moreSheetVisible: boolean = false;
  @State private moreSheetPresentationId: string = '';
  private moreSheetGeneration: number = 0;
  private moreSheetLayerActive: boolean = false;
  private grabberTouchStartY: number = 0;
  private grabberTriggered: boolean = false;

  private isIslandModule(module: string): boolean {
    return module === 'autoPage' || module === 'tts' || module === 'appearance' || module === 'settings';
  }

  private isBaseIslandModule(module: string): boolean {
    const location = this.motion.baseContentLocation();
    return location.level === 'secondary' && location.module === module;
  }

  private isIslandSlotMounted(module: string): boolean {
    if (module === 'home') return true;
    if (module === 'autoPage') return this.mountedAutoPage;
    if (module === 'tts') return this.mountedTts;
    if (module === 'appearance') return this.mountedAppearance;
    if (module === 'settings') return this.mountedSettings;
    return false;
  }

  private ensureIslandSlotMounted(module: string): void {
    if (module === 'autoPage' && !this.mountedAutoPage) this.mountedAutoPage = true;
    else if (module === 'tts' && !this.mountedTts) this.mountedTts = true;
    else if (module === 'appearance' && !this.mountedAppearance) this.mountedAppearance = true;
    else if (module === 'settings' && !this.mountedSettings) this.mountedSettings = true;
  }

  private resetMountedIslandSlots(): void {
    this.mountedAutoPage = false;
    this.mountedTts = false;
    this.mountedAppearance = false;
    this.mountedSettings = false;
  }

  aboutToAppear(): void {
    this.deliveredFrame = this.panelFrame;
    this.motion.mount();
  }

  aboutToDisappear(): void {
    this.resetMountedIslandSlots();
    this.moreSheetVisible = false;
    this.moreSheetPresentationId = '';
    this.moreSheetModule = '';
    if (this.moreSheetLayerActive) {
      this.moreSheetLayerActive = false;
      this.onIntent({ kind: 'temporaryLayerChange', active: false, layer: 'moreMenu' });
    }
    this.motion.unmount();
  }

  private moreSheetSurfaceWidth(): number {
    const viewportWidth = this.minimumHost.currentLayout().viewportWidth;
    const specMax = resolveSheetSpec('download-sheet').maxWidth;
    if (this.minimumHost.baseLayout().isExpanded()) {
      return Math.min(420, specMax, Math.max(280, viewportWidth - 32));
    }
    return Math.min(specMax, viewportWidth);
  }

  private moreSheetMaxHeight(): number {
    const viewportHeight = this.minimumHost.currentLayout().viewportHeight;
    const ratio = this.minimumHost.baseLayout().isExpanded() ? 0.86 : 0.78;
    return Math.max(320, Math.round(viewportHeight * ratio));
  }

  private moreSheetModuleName(presentationId: string): 'autoPage' | 'tts' | 'appearance' | 'settings' {
    const module = presentationId.split(':')[0];
    if (module === 'autoPage' || module === 'tts' || module === 'appearance') return module;
    return 'settings';
  }

  private moduleMoreSheetTitle(module: string): string {
    if (module === 'autoPage') return '更多翻页选项';
    if (module === 'tts') return '听书详细设置';
    if (module === 'appearance') return '阅读外观设置';
    return '更多阅读设置';
  }

  private openModuleMoreSheet(module: 'autoPage' | 'tts' | 'appearance' | 'settings'): void {
    if (!this.motion.mounted() || this.motion.directSheetVisible() || !this.motionPaint.controlPresented) return;
    if (this.moreSheetVisible && this.moreSheetModule === module) return;
    const generation = ++this.moreSheetGeneration;
    this.moreSheetModule = module;
    this.moreSheetPresentationId = `${module}:${generation}`;
    this.moreSheetVisible = true;
    if (!this.moreSheetLayerActive) {
      this.moreSheetLayerActive = true;
      this.onIntent({ kind: 'temporaryLayerChange', active: true, layer: 'moreMenu' });
    }
  }

  private dismissModuleMoreSheet(): void {
    if (!this.moreSheetVisible && this.moreSheetPresentationId.length === 0) return;
    this.moreSheetVisible = false;
  }

  private requestCloseMoreModuleSheet(presentationId: string): void {
    if (presentationId.length === 0 || presentationId !== this.moreSheetPresentationId) return;
    this.moreSheetVisible = false;
  }

  private finishMoreModuleSheet(presentationId: string): void {
    if (presentationId.length === 0 || presentationId !== this.moreSheetPresentationId) return;
    this.moreSheetVisible = false;
    this.moreSheetPresentationId = '';
    this.moreSheetModule = '';
    if (this.moreSheetLayerActive) {
      this.moreSheetLayerActive = false;
      this.onIntent({ kind: 'temporaryLayerChange', active: false, layer: 'moreMenu' });
    }
  }

  @Builder
  private moduleMoreSheetHeader(presentationId: string) {
    Row() {
      Text(this.moduleMoreSheetTitle(this.moreSheetModuleName(presentationId)))
        .fontSize(18)
        .fontWeight(FontWeight.Bold)
        .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
        .lineHeight('24fp')
        .maxLines(1)
        .textOverflow({ overflow: TextOverflow.Ellipsis })
        .layoutWeight(1);
      Button({ type: ButtonType.Circle, stateEffect: true }) {
        Image(readerPaperActionIcon('close', this.appScheme))
          .width(16)
          .height(16);
      }
      .width(32)
      .height(32)
      .backgroundColor(readerAppColor('TOK_READ_PILL', this.appScheme))
      .accessibilityText('关闭')
      .accessibilityRole(AccessibilityRoleType.BUTTON)
      .onClick((): void => { this.requestCloseMoreModuleSheet(presentationId); });
    }
    .width('100%')
    .padding({ left: 20, right: 20, top: 18, bottom: 10 })
    .alignItems(VerticalAlign.Center);
  }

  @Builder
  private moduleMoreSheetContent(presentationId: string) {
    Column() {
      ReaderControlPanelSingleModule({
        scene: this.createMoreSheetSceneFor(this.moreSheetModuleName(presentationId)),
        launch: this.panelFrame.launch,
        module: this.moreSheetModuleName(presentationId),
        moreSheetMode: true,
      });
    }
    .width('100%')
    .padding({ left: 16, right: 16, bottom: 20 });
  }

  private onControlSessionChanged(): void {
    this.motion.onControlSessionChanged();
    if (this.moreSheetModule.length > 0 &&
      (this.controlSession.location.level !== 'secondary' ||
        this.controlSession.location.module !== this.moreSheetModule)) {
      this.dismissModuleMoreSheet();
    }
  }

  @Builder
  private accessibleControlActions() {
    Text('关闭控制栏并返回阅读').width(1).height(1)
      .accessibilityRole(AccessibilityRoleType.BUTTON)
      .enabled(this.motion.controlActionInputEnabled())
      .onClick(this.motion.controlActionHandler((): void => {
        if (this.motion.controlActionInputEnabled()) { this.onIntent({ kind: 'inputActivity' }); this.onIntent({ kind: 'dismiss' }); }
      }));
    if (!this.currentFacts().geometry.fixedIsland && this.motion.contentLocation().level === 'secondary') {
      Text(this.motion.contentLocation().form === 'full' ? '收回快捷控制栏' : '展开完整控制栏')
        .width(1).height(1).accessibilityRole(AccessibilityRoleType.BUTTON)
        .enabled(this.motion.controlActionInputEnabled() && this.motion.contentInputEnabled())
        .onClick(this.motion.controlActionHandler((): void => {
          this.motion.activateAccessibleGrabber();
        }));
    }
  }

  private listSessionKey(): string {
    return `${this.currentFacts().document.source.id}:${this.currentFacts().document.bookTitle}:${this.currentFacts().geometry.openRevision}`;
  }

  private surfaceMaterial(role: ReaderSurfaceMaterialRole): ReaderSurfaceMaterialDecision {
    return readerSurfaceMaterialDecision(role, this.navigationPreferences, this.appScheme, this.systemScheme);
  }

  private scrimModifier(native: boolean): ReaderModalScrimModifier {
    const key = `${this.appScheme}:${native}:${this.navigationPreferences.override}:${this.navigationPreferences.renderMode}`;
    if (this.cachedScrimModifier === undefined || this.cachedScrimKey !== key) {
      this.cachedScrimKey = key;
      this.cachedScrimModifier = new ReaderModalScrimModifier(this.navigationPreferences, this.appScheme,
        readerAppColor('app.scrim.warmModal', this.appScheme), native, true, true);
    }
    return this.cachedScrimModifier;
  }

  private fullFillModifier(): ReaderPanelFrame {
    const frosted = this.surfaceMaterial('controlPanel').frosted;
    const key = `${this.appScheme}:${frosted ? 1 : 0}`;
    if (this.cachedFullFillFrame === undefined || this.cachedFullFillScheme !== key) {
      this.cachedFullFillScheme = key;
      this.cachedFullFillFrame = new ReaderPanelFrame('reader-full-fill', this.appScheme, false, undefined, undefined, frosted);
    }
    return this.cachedFullFillFrame;
  }

  private quickFillModifier(): ReaderPanelFrame {
    const frosted = this.surfaceMaterial('controlPanel').frosted;
    const key = `${this.appScheme}:${frosted ? 1 : 0}`;
    if (this.cachedQuickFillFrame === undefined || this.cachedQuickFillScheme !== key) {
      this.cachedQuickFillScheme = key;
      this.cachedQuickFillFrame = new ReaderPanelFrame('reader-quick-fill', this.appScheme, false, undefined, undefined, frosted);
    }
    return this.cachedQuickFillFrame;
  }

  // The production component owns both the clock and every actor builder.
  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      if (this.motionPaint.controlActorsRetained || this.motionPaint.controlPresented || this.currentFacts().launch.sample !== undefined) {
      ReaderControlTopBar({ owner: this.topBarOwner });
      if (this.minimumHost.hasBasePresentation() || !this.motion.directSheetVisible()) {
      Stack({ alignContent: Alignment.TopStart }) {
        Stack()
          .id('reader-control-motion-shell')
          .width(this.motion.baseLayoutFrame().shell.width).height(this.motion.baseLayoutFrame().shell.height)
          .position({ x: 0, y: this.motion.baseLayoutFrame().shell.y })
          .backgroundColor(this.motionPaint.visualVisibilityProgress > 0 && this.surfaceMaterial('controlPanel').frosted ?
            Color.Transparent : readerAppColor('TOK_READ_SURFACE', this.appScheme))
          .backgroundEffect(this.motionPaint.visualVisibilityProgress > 0 &&
            this.surfaceMaterial('controlPanel').frosted ? readerFrostedPanelMaterial(this.appScheme) : undefined)
          .borderRadius(TOK_RADIUS_XL)
          .border({ width: 1, color: readerAppColor('app.border.sheetHighlight', this.appScheme) })
          .outline({ width: 1, color: readerAppColor('app.border.sheetOutline', this.appScheme), radius: TOK_RADIUS_XL })
          .shadow(this.surfaceMaterial('controlPanel').native ?
            READER_NO_SHADOW : readerFloatingHudShadow(this.appScheme, 'bottom'))
          .opacity(this.motion.baseLayoutFrame().shell.opacity)
          // The shell is a visual actor only.  A full-size Block here steals
          // pointer hit testing from the mounted header/content actors below,
          // so taps such as the collapse action never reach their onClick.
          .hitTestBehavior(HitTestMode.None);
        Stack()
          .id('reader-control-full-sheet-backing')
          .width(this.motion.baseLayoutFrame().shell.width).height(this.motion.baseLayoutFrame().shell.height)
          .position({ x: 0, y: this.motion.baseLayoutFrame().shell.y })
          .backgroundColor(readerAppColor('app.surface.sheetBacking', this.appScheme))
          .borderRadius(TOK_RADIUS_XL)
          .opacity(!this.surfaceMaterial('controlPanel').frosted &&
            this.motion.baseContentLocation().level === 'secondary' ?
            this.motion.baseLayoutFrame().progress : 0)
          .hitTestBehavior(HitTestMode.None);
        Stack()
          .id('reader-control-full-content-surface')
          .width(this.motion.baseLayoutFrame().contentSurface.width).height(this.motion.baseLayoutFrame().contentSurface.height)
          .position({ x: this.motion.baseLayoutFrame().contentSurface.x, y: this.motion.baseLayoutFrame().contentSurface.y })
          .attributeModifier(this.fullFillModifier())
          .opacity(readerControlHasFullContentSurface(this.motion.baseContentLocation().module) ?
            this.motion.baseLayoutFrame().contentSurface.opacity : 0)
          .visibility(Visibility.Visible)
          .enabled(false).hitTestBehavior(HitTestMode.None);
        // Original Quick card (e.g. 924:69) is distinct from FullContentSurface.
        // TTS and Home own their own painted cards, so they are not doubled.
        Stack()
          .id('reader-control-quick-content-surface')
          .width(this.motion.baseLayoutFrame().content.width).height(this.motion.baseLayoutFrame().content.height)
          .position({ x: this.motion.baseLayoutFrame().content.x, y: this.motion.baseLayoutFrame().content.y })
          .attributeModifier(this.quickFillModifier())
          .opacity(this.motion.baseContentLocation().level !== 'home' && readerControlHasQuickContentSurface(this.motion.baseContentLocation().module) ?
            this.motion.baseLayoutFrame().content.opacity * (1 - this.motion.baseLayoutFrame().progress) : 0)
          .hitTestBehavior(HitTestMode.None);
        Stack({ alignContent: Alignment.TopStart }) {
          Stack({ alignContent: Alignment.TopStart }) { this.controlContent(); }
            .translate({ x: this.motion.directSheetVisible() ? 0 : this.motionPaint.moduleMotionX,
              y: this.motion.directSheetVisible() ? 0 : this.motionPaint.moduleMotionY })
            .opacity(this.motion.directSheetVisible() ? 1 : this.motionPaint.moduleMotionOpacity)
            .width(this.motion.baseLayoutFrame().content.width).height(this.motion.baseLayoutFrame().content.height)
            .position({ x: 0, y: 0 });
        }
          .width(this.motion.baseLayoutFrame().content.width).height(this.motion.baseLayoutFrame().content.height)
          .position({ x: this.motion.baseLayoutFrame().content.x, y: this.motion.baseLayoutFrame().content.y })
          .id('reader-control-motion-content-clip')
          .borderRadius(8 + 4 * this.motion.baseLayoutFrame().progress)
          .clip(true).opacity(this.motion.baseLayoutFrame().content.opacity)
          .enabled(!this.motion.directSheetVisible() && this.motion.contentInputEnabled())
          .hitTestBehavior(!this.motion.directSheetVisible() && this.motionPaint.visualVisibilityProgress > 0 ? HitTestMode.Default : HitTestMode.None);
        // Strokes stay above opaque scrolling rows. Each remains paired with
        // its own source surface rather than borrowing the other actor's rect.
        Stack()
          .id('reader-control-content-outline')
          .width(this.motion.baseLayoutFrame().content.width).height(this.motion.baseLayoutFrame().content.height)
          .position({ x: this.motion.baseLayoutFrame().content.x, y: this.motion.baseLayoutFrame().content.y })
          .borderRadius(8 + 4 * this.motion.baseLayoutFrame().progress)
          .border({ width: TOK_BORDER_W, color: readerAppColor(this.motion.baseContentLocation().module === 'settings' &&
            this.motion.baseLayoutFrame().progress === 0 ? 'TOK_LINE_STRONG' : 'TOK_LINE', this.appScheme) })
          .opacity(this.motion.baseContentLocation().level !== 'home' && readerControlHasQuickContentSurface(this.motion.baseContentLocation().module) ?
            this.motion.baseLayoutFrame().content.opacity * (1 - this.motion.baseLayoutFrame().progress) : 0)
          .hitTestBehavior(HitTestMode.None);
        Stack()
          .id('reader-control-full-content-outline')
          .width(this.motion.baseLayoutFrame().contentSurface.width).height(this.motion.baseLayoutFrame().contentSurface.height)
          .position({ x: this.motion.baseLayoutFrame().contentSurface.x, y: this.motion.baseLayoutFrame().contentSurface.y })
          .borderRadius(12)
          .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.appScheme) })
          .opacity(readerControlHasFullContentSurface(this.motion.baseContentLocation().module) ?
            this.motion.baseLayoutFrame().contentSurface.opacity : 0)
          .hitTestBehavior(HitTestMode.None);
        Stack({ alignContent: Alignment.TopStart }) { ReaderControlHeaderChrome({ scene: this.headerScene }); }
          .width(this.motion.baseLayoutFrame().header.width).height(this.motion.baseLayoutFrame().header.height)
          .position({ x: this.motion.baseLayoutFrame().header.x, y: this.motion.baseLayoutFrame().header.y })
          .opacity(this.motion.baseLayoutFrame().header.opacity)
          // Default admits the child collapse action and masks lower siblings.
          // Block here would skip every child, leaving a visible but dead button.
          .zIndex(2)
          .hitTestBehavior(!this.motion.directSheetVisible() && this.currentFacts().geometry.temporary.layer === '' &&
            this.motion.baseLayoutFrame().header.opacity > 0 ? HitTestMode.Default : HitTestMode.None)
          .enabled(!this.motion.directSheetVisible() && this.currentFacts().geometry.inputEnabled && this.motionPaint.visualVisibilityProgress > 0 &&
            this.motionPaint.visualHeldPointerId < 0 &&
            (this.currentFacts().geometry.temporary.layer === '' || this.currentFacts().geometry.temporary.layer === 'moreMenu') &&
            this.motion.baseLayoutFrame().header.opacity > 0)
          .accessibilityLevel(this.motion.directSheetVisible() || this.currentFacts().geometry.temporary.layer !== '' ? 'no-hide-descendants' : 'auto');
        if (!this.motion.directSheetVisible()) {
          ReaderControlHeaderAction({ scene: this.headerScene });
        }
        Stack({ alignContent: Alignment.TopStart }) { ReaderControlBrightnessRail({ quick: this.quickHome }); }
          .width(this.motion.baseLayoutFrame().brightness.width).height(this.motion.baseLayoutFrame().brightness.height)
          .position({ x: this.motion.baseLayoutFrame().brightness.x, y: this.motion.baseLayoutFrame().brightness.y })
          .animation({ duration: 0 })
          .opacity(this.motion.baseLayoutFrame().brightness.opacity)
          .animation(this.currentFacts().geometry.reduceMotion ? { duration: 0 } : { duration: 180, curve: readerMotionStandardCurve() })
          // HitTestMode.None excludes only this container, not its children.
          // Retain the authored actors, but retire the whole faded subtree.
          .enabled(!this.motion.directSheetVisible() && this.motion.contentInputEnabled() &&
            (this.currentFacts().geometry.temporary.layer === '' || this.currentFacts().geometry.temporary.layer === 'moreMenu') &&
            this.motion.baseLayoutFrame().brightness.opacity > 0)
          .hitTestBehavior(!this.motion.directSheetVisible() && this.currentFacts().geometry.temporary.layer === '' &&
            this.motion.baseLayoutFrame().brightness.opacity > 0 ? HitTestMode.Default : HitTestMode.None)
          .accessibilityLevel(!this.motion.directSheetVisible() && this.motion.contentInputEnabled() &&
            this.currentFacts().geometry.temporary.layer === '' &&
            this.motion.baseLayoutFrame().brightness.opacity > 0 ? 'auto' : 'no-hide-descendants');
        Stack({ alignContent: Alignment.TopStart }) { this.moduleNavBar(); }
          .width(this.motion.baseLayoutFrame().navigation.width).height(this.motion.baseLayoutFrame().navigation.height)
          .position({ x: this.motion.baseLayoutFrame().navigation.x, y: this.motion.baseLayoutFrame().navigation.y })
          .opacity(this.motion.baseLayoutFrame().navigation.opacity)
          // The modal Popup owns background input. Keep the native Button
          // paint stable while dispatch and accessibility are suspended.
          .enabled(this.motion.navigationInputEnabled(true))
          .accessibilityLevel(!this.motion.directSheetVisible() && !this.topBarOwner.menuVisible() && !this.motion.hasCurrentModalInput() &&
            this.motion.baseLayoutFrame().navigation.opacity > 0 ? 'auto' : 'no-hide-descendants')
          .hitTestBehavior(!this.motion.directSheetVisible() && this.motion.baseLayoutFrame().navigation.opacity > 0 ? HitTestMode.Default : HitTestMode.None);
        // The cap and central grabber retain their one gesture owner.
        if (this.currentFacts().geometry.fixedIsland) {
          Row()
            .width(36).height(4).borderRadius(2)
            .backgroundColor(readerAppColor('TOK_READ_HANDLE', this.appScheme))
            .position({ x: (this.minimumHost.baseLayout().fullPanelWidth - 36) / 2,
              y: this.motion.baseLayoutFrame().shell.y + 11 })
            .id('reader-control-island-grabber')
            .zIndex(3).hitTestBehavior(HitTestMode.None).accessibilityLevel('no');
          if (this.motion.baseContentLocation().level === 'secondary' &&
            this.isIslandModule(this.motion.baseContentLocation().module) && !this.motion.directSheetVisible()) {
            Row()
              .width(72)
              .height(26)
              .position({ x: (this.minimumHost.baseLayout().fullPanelWidth - 72) / 2,
                y: this.motion.baseLayoutFrame().shell.y })
              .id('reader-control-island-grabber-hit')
              .zIndex(4)
              .accessibilityRole(AccessibilityRoleType.BUTTON)
              .accessibilityText(`${this.moduleMoreSheetTitle(this.motion.baseContentLocation().module)}，点击打开更多选项`)
              .onClick((): void => {
                const mod = this.motion.baseContentLocation().module;
                if (mod === 'autoPage' || mod === 'tts' || mod === 'appearance' || mod === 'settings') {
                  this.openModuleMoreSheet(mod);
                }
              })
              .onTouch((event: TouchEvent): void => {
                if (event.touches.length === 0) return;
                const y = event.touches[0].y;
                if (event.type === TouchType.Down) {
                  this.grabberTouchStartY = y;
                  this.grabberTriggered = false;
                } else if (event.type === TouchType.Move && !this.grabberTriggered && this.grabberTouchStartY - y >= 16) {
                  this.grabberTriggered = true;
                  const mod = this.motion.baseContentLocation().module;
                  if (mod === 'autoPage' || mod === 'tts' || mod === 'appearance' || mod === 'settings') {
                    this.openModuleMoreSheet(mod);
                  }
                }
              });
          }
        } else {
        ReaderControlHeaderGrabCap({ scene: this.headerScene });

        Stack({ alignContent: Alignment.TopStart }) {
          // Paint from the same actor used by the spatial axis. Stack margin
          // alignment must not become a second source of vertical placement.
          Row().width(this.motion.baseLayoutFrame().grabber.width).height(this.motion.baseLayoutFrame().grabber.height).borderRadius(2)
            .backgroundColor(readerAppColor('TOK_READ_HANDLE', this.appScheme))
            .position({ x: this.motion.baseLayoutFrame().grabber.x - (this.minimumHost.baseLayout().fullPanelWidth - 72) / 2,
              y: this.motion.baseLayoutFrame().grabber.y - this.motion.baseLayoutFrame().shell.y })
            .id('reader-control-motion-grabber-bar').opacity(this.motion.baseLayoutFrame().grabber.opacity);
        }
        .width(72).height(28)
        .id('reader-control-motion-grabber')
        .zIndex(3)
        .position({ x: (this.minimumHost.baseLayout().fullPanelWidth - 72) / 2, y: this.motion.baseLayoutFrame().shell.y })
        .hitTestBehavior(!this.motion.directSheetVisible() ? HitTestMode.Block : HitTestMode.None)
        .accessibilityText(this.motion.baseContentLocation().level === 'home' ?
          '控制栏拖动区域，向下关闭' : this.motion.baseContentLocation().form === 'full' ?
            '完整控制栏，向下收回快捷控制栏' : '快捷控制栏，向上展开，向下关闭')
        .accessibilityRole(AccessibilityRoleType.BUTTON)
        .accessibilityLevel('no')
        .accessibilityVirtualNode(this.accessibleControlActions)
        .onTouch(this.motion.controlTouchHandler());
        }
        }
        .width(this.minimumHost.baseLayout().fullPanelWidth).height(this.motion.basePanelHeight())
        .id('reader-control-motion-dock')
        .renderGroup(!this.surfaceMaterial('controlPanel').frosted && this.motionPaint.visibilityAnimating)
        .customProperty('readerLayoutInvariant', typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD
          ? { role: 'modal-overlay', id: 'reading-controls', active: !this.motion.directSheetVisible() && this.motionPaint.visualVisibilityProgress > 0,
            intercepts: !this.motion.directSheetVisible() && this.currentFacts().geometry.inputEnabled && (this.motionPaint.visualVisibilityProgress > 0 || this.motionPaint.visualHeldPointerId >= 0) } as LayoutInvariantTag : undefined)
        .customProperty('readerLayoutDebugExcluded', this.motion.directSheetVisible())
        .translate({ x: 0, y: this.motionPaint.dockTranslateY })
        .opacity(this.motionPaint.dockOpacity)
        .position({ x: this.motion.baseDockLeft(), y: this.motion.basePresentedDockTop() })
        .onTouch((event: TouchEvent): void => this.motion.onDockPlacementTouch(event))
        // A held pointer may reach the hidden endpoint before UP. Retiring
        // its ancestor here loses UP/CANCEL and leaves the runtime held.
        .enabled(!this.motion.directSheetVisible() && this.currentFacts().geometry.inputEnabled && (this.motionPaint.visualVisibilityProgress > 0 || this.motionPaint.visualHeldPointerId >= 0))
        .accessibilityLevel(this.motion.directSheetVisible() ? 'no-hide-descendants' : 'auto')
        .hitTestBehavior(!this.motion.directSheetVisible() && this.currentFacts().geometry.inputEnabled && (this.motionPaint.visualVisibilityProgress > 0 || this.motionPaint.visualHeldPointerId >= 0) ?
          HitTestMode.Transparent : HitTestMode.None);
      }
      if (this.motion.directSheetVisible() || (!this.currentFacts().geometry.fixedIsland && this.motion.contentLocation().level === 'secondary' && this.motion.baseLayoutFrame().progress > 0.01)) {
        Stack().width('100%').height('100%').id('reader-control-direct-sheet-scrim')
          .attributeModifier(this.scrimModifier(this.surfaceMaterial('controlPanel').native))
          .expandSafeArea([SafeAreaType.SYSTEM, SafeAreaType.CUTOUT],
            [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM, SafeAreaEdge.START, SafeAreaEdge.END])
          .opacity(this.motion.directSheetVisible() ? this.motionPaint.directSheetScrimOpacity : this.motion.baseLayoutFrame().progress)
          .onTouch((event: TouchEvent): void => event.stopPropagation())
          .accessibilityLevel('no').onClick((): void => {
            if (this.motion.directSheetVisible()) this.motion.closeDirectSheet();
            else this.motion.collapseControl();
          });
      }
      if (this.motion.directSheetVisible()) {
        Stack({ alignContent: Alignment.TopStart }) {
          Stack()
            .id('reader-control-direct-sheet-shell')
            .width(this.motion.directSheetLayoutFrame().shell.width).height(this.motion.directSheetLayoutFrame().shell.height)
            .position({ x: 0, y: this.motion.directSheetLayoutFrame().shell.y })
            .backgroundColor(readerAppColor('app.surface.sheetBacking', this.appScheme))
            .borderRadius(TOK_RADIUS_XL)
            .border({ width: 1, color: readerAppColor('app.border.sheetHighlight', this.appScheme) })
            .outline({ width: 1, color: readerAppColor('app.border.sheetOutline', this.appScheme), radius: TOK_RADIUS_XL })
            .shadow(this.surfaceMaterial('controlPanel').native ?
              READER_NO_SHADOW : readerFloatingHudShadow(this.appScheme, 'bottom'))
            .hitTestBehavior(HitTestMode.None);
          Stack()
            .id('reader-control-direct-sheet-full-surface')
            .width(this.motion.directSheetLayoutFrame().contentSurface.width).height(this.motion.directSheetLayoutFrame().contentSurface.height)
            .position({ x: this.motion.directSheetLayoutFrame().contentSurface.x, y: this.motion.directSheetLayoutFrame().contentSurface.y })
            .attributeModifier(this.fullFillModifier())
            .opacity(readerControlHasFullContentSurface(this.motion.contentLocation().module) ?
              this.motion.directSheetLayoutFrame().contentSurface.opacity : 0)
            .enabled(false).hitTestBehavior(HitTestMode.None);
          Stack({ alignContent: Alignment.TopStart }) {
            this.directSheetControlContent();
          }
            .width(this.motion.directSheetLayoutFrame().content.width).height(this.motion.directSheetLayoutFrame().content.height)
            .position({ x: this.motion.directSheetLayoutFrame().content.x, y: this.motion.directSheetLayoutFrame().content.y })
            .id('reader-control-direct-sheet-content-clip')
            .borderRadius(12)
            .clip(true)
            .enabled(this.motion.contentInputEnabled())
            .hitTestBehavior(this.motionPaint.visualVisibilityProgress > 0 && !this.motionPaint.directSheetClosing ? HitTestMode.Default : HitTestMode.None);
          Stack()
            .id('reader-control-direct-sheet-full-outline')
            .width(this.motion.directSheetLayoutFrame().contentSurface.width).height(this.motion.directSheetLayoutFrame().contentSurface.height)
            .position({ x: this.motion.directSheetLayoutFrame().contentSurface.x, y: this.motion.directSheetLayoutFrame().contentSurface.y })
            .borderRadius(12)
            .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.appScheme) })
            .opacity(readerControlHasFullContentSurface(this.motion.contentLocation().module) ?
              this.motion.directSheetLayoutFrame().contentSurface.opacity : 0)
            .hitTestBehavior(HitTestMode.None);
          Stack({ alignContent: Alignment.TopStart }) { ReaderControlHeaderChrome({ scene: this.directSheetHeaderScene }); }
            .width(this.motion.directSheetLayoutFrame().header.width).height(this.motion.directSheetLayoutFrame().header.height)
            .position({ x: this.motion.directSheetLayoutFrame().header.x, y: this.motion.directSheetLayoutFrame().header.y })
            .opacity((this.motion.contentLocation().module === 'replace') ? 1 : this.motion.directSheetLayoutFrame().header.opacity)
            .zIndex(2)
            .hitTestBehavior(this.currentFacts().geometry.temporary.layer === '' && !this.motionPaint.directSheetClosing ? HitTestMode.Default : HitTestMode.None)
            .enabled(this.currentFacts().geometry.inputEnabled && !this.motionPaint.directSheetClosing &&
              this.motionPaint.visualVisibilityProgress > 0 && this.motionPaint.visualHeldPointerId < 0 &&
              (this.currentFacts().geometry.temporary.layer === '' || this.currentFacts().geometry.temporary.layer === 'moreMenu'))
            .accessibilityLevel(this.currentFacts().geometry.temporary.layer !== '' || this.motionPaint.directSheetClosing ? 'no-hide-descendants' : 'auto');
          ReaderControlHeaderAction({ scene: this.directSheetHeaderScene });
        }
        .width(this.minimumHost.directSheetLayout().fullPanelWidth).height(this.motion.directSheetHeight())
        .id('reader-control-direct-sheet-host')
        .renderGroup(this.motionPaint.visibilityAnimating ||
          (this.motionPaint.visualDirectSheet && this.motionPaint.visualTransitionKind === 'navigate'))
        .customProperty('readerLayoutInvariant', typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD
          ? { role: 'modal-overlay', id: 'reading-direct-sheet', active: !this.motionPaint.directSheetClosing && this.motionPaint.visualVisibilityProgress > 0,
            intercepts: this.currentFacts().geometry.inputEnabled && !this.motionPaint.directSheetClosing && this.motionPaint.visualVisibilityProgress > 0 } as LayoutInvariantTag : undefined)
        .translate({ x: this.motionPaint.directSheetTranslateX,
          y: this.motionPaint.dockTranslateY + this.motionPaint.directSheetTranslateY })
        .opacity(this.motionPaint.directSheetOpacity)
        .position({ x: this.motion.directSheetLeft(), y: this.motion.directSheetPresentedTop() })
        .onTouch((event: TouchEvent): void => {
          event.stopPropagation();
          this.motion.onDockPlacementTouch(event);
        })
        .enabled(this.currentFacts().geometry.inputEnabled && !this.motionPaint.directSheetClosing && this.motionPaint.visualVisibilityProgress > 0)
        .accessibilityLevel(this.motionPaint.directSheetClosing ? 'no-hide-descendants' : 'auto')
        .hitTestBehavior(this.currentFacts().geometry.inputEnabled && !this.motionPaint.directSheetClosing && this.motionPaint.visualVisibilityProgress > 0 ?
          HitTestMode.Default : HitTestMode.None);
      }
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
            content: (): void => { this.controlMoreMenu(id); },
            onRequestClose: (): void => { this.topBarOwner.requestCloseMoreSheet(id); },
            onClosed: (): void => { this.topBarOwner.finishMoreSheet(id); },
          });
        }, (id: string): string => id);
      }
      if (this.moreSheetPresentationId.length > 0) {
        ForEach([this.moreSheetPresentationId], (id: string): void => {
          ReaderBottomSheet({
            visible: this.moreSheetVisible,
            specId: 'download-sheet',
            surfaceWidth: this.moreSheetSurfaceWidth(),
            maxSurfaceHeight: this.moreSheetMaxHeight(),
            scheme: this.appScheme === 'night' ? 'night' : 'day',
            reduceMotion: this.currentFacts().geometry.reduceMotion,
            nativeId: `reader-control-more-sheet-${this.moreSheetModuleName(id)}`,
            drainPendingClose: true,
            hasHeader: true,
            scrollable: true,
            header: (): void => { this.moduleMoreSheetHeader(id); },
            content: (): void => { this.moduleMoreSheetContent(id); },
            onRequestClose: (): void => { this.requestCloseMoreModuleSheet(id); },
            onClosed: (): void => { this.finishMoreModuleSheet(id); },
          });
        }, (id: string): string => id);
      }
    }
    .visibility(this.currentFacts().geometry.obscured ? Visibility.Hidden : Visibility.Visible)
    .width(this.minimumHost.currentLayout().viewportWidth)
    .height(this.minimumHost.currentLayout().viewportHeight)
    .accessibilityLevel(this.motionPaint.controlPresented || this.currentFacts().launch.sample !== undefined ? 'auto' : 'no-hide-descendants')
    .hitTestBehavior(HitTestMode.Transparent)
    .onAreaChange((_previous: Area, current: Area): void => {
      this.motion.panelAreaChanged(current);
    });
  }

  @Builder
  private islandModuleSlot(module: 'autoPage' | 'tts' | 'appearance' | 'settings', scene: ReaderControlPanelModuleScene) {
    Stack({ alignContent: Alignment.TopStart }) {
      ReaderControlPanelSingleModule({ scene, launch: this.panelFrame.launch, module });
    }
    .width('100%')
    .height('100%')
    .visibility(this.isBaseIslandModule(module) ? Visibility.Visible : Visibility.None)
    .enabled(this.isBaseIslandModule(module))
    .hitTestBehavior(this.isBaseIslandModule(module) ? HitTestMode.Default : HitTestMode.None)
    .accessibilityLevel(this.isBaseIslandModule(module) ? 'auto' : 'no-hide-descendants');
  }

  @Builder
  private controlContent() {
    // Keep visited island module trees alive in a Stack to avoid unmount/remount jank.
    Stack({ alignContent: Alignment.TopStart }) {
      if (this.minimumHost.hasBasePresentation()) {
        Stack({ alignContent: Alignment.TopStart }) {
          Scroll() { this.homeContent(); }
            .id('reader-control-module-home')
            .width(this.motion.baseLayoutFrame().content.width).height(this.motion.baseLayoutFrame().content.height).edgeEffect(EdgeEffect.None)
            .enableScrollInteraction(!readerControlExtentFits(this.quickHome.homeContentMinimumHeight(), this.motion.baseLayoutFrame().content.height));
        }
        .width('100%')
        .height('100%')
        .visibility(this.motion.baseContentLocation().level === 'home' ? Visibility.Visible : Visibility.None)
        .enabled(this.motion.baseContentLocation().level === 'home')
        .hitTestBehavior(this.motion.baseContentLocation().level === 'home' ? HitTestMode.Default : HitTestMode.None)
        .accessibilityLevel(this.motion.baseContentLocation().level === 'home' ? 'auto' : 'no-hide-descendants');
        if (this.mountedAutoPage || this.isBaseIslandModule('autoPage')) {
          this.islandModuleSlot('autoPage', this.autoPageScene);
        }
        if (this.mountedTts || this.isBaseIslandModule('tts')) {
          this.islandModuleSlot('tts', this.ttsScene);
        }
        if (this.mountedAppearance || this.isBaseIslandModule('appearance')) {
          this.islandModuleSlot('appearance', this.appearanceScene);
        }
        if (this.mountedSettings || this.isBaseIslandModule('settings')) {
          this.islandModuleSlot('settings', this.settingsScene);
        }
        if (this.motion.baseContentLocation().level === 'secondary' &&
          !this.isIslandModule(this.motion.baseContentLocation().module)) {
          ReaderControlPanelModuleContent({ scene: this.moduleScene, launch: this.panelFrame.launch });
        }
      }
    }
    .id('reader-control-content-host')
    .width(this.motion.baseLayoutFrame().content.width).height(this.motion.baseLayoutFrame().content.height);
  }

  @Builder
  private directSheetControlContent() {
    Stack({ alignContent: Alignment.TopStart }) {
      if (this.minimumHost.minimumPresentationAvailable()) {
        ReaderControlPanelModuleContent({ scene: this.directSheetModuleScene, launch: this.panelFrame.launch });
      }
    }
    .id('reader-control-direct-sheet-content-host')
    .width(this.motion.directSheetLayoutFrame().content.width).height(this.motion.directSheetLayoutFrame().content.height);
  }

  @State private quickOrModulePress: string = '';
  private quickOrModulePointer: number = -1;

  private observeQuickOrModulePress(event: TouchEvent, key: string, enabled: boolean): void {
    if (this.quickOrModulePress.length > 0 && this.quickOrModulePress !== key) return;
    const next = readerPressPointer(event, this.quickOrModulePointer, enabled);
    if (next === this.quickOrModulePointer) return;
    this.quickOrModulePointer = next;
    readerAnimatePress(this.getUIContext(), this.currentFacts().geometry.reduceMotion, (): void => { this.quickOrModulePress = next < 0 ? '' : key; });
  }

  @Builder
  private homeContent() {
    Column({ space: READER_CONTROL_HOME_SECTION_GAP }) {
      ReaderControlQuickHomeActions({ quick: this.quickHome }); this.chapterProgress();
      if (!this.minimumHost.baseLayout().topBarVisible) ReaderControlShortWindowActions({ owner: this.topBarOwner });
    }
      .width(this.motion.baseLayoutFrame().content.width).alignItems(HorizontalAlign.Start);
  }

  private onPageBookmarkStatusChanged(): void {
    const fill = this.currentFacts().document.bookmarks.pageStatus === 'bookmarked' ? 1 : 0;
    if (fill === this.pageBookmarkFill) return;
    if (!this.motion.mounted()) { this.pageBookmarkFill = fill; return; }
    const lifecycle = this.motion.mountGeneration();
    const finish = (): void => {
      if (!this.currentFacts().geometry.reduceMotion && fill === 1 && this.motion.mounted() && this.motion.mountGeneration() === lifecycle &&
        this.pageBookmarkFill === 1) {
        this.getUIContext().animateTo(readerMotionAnimateParam('reader.control.handle.snap', false),
          (): void => { this.pageBookmarkTuck = 1; });
      }
    };
    this.getUIContext().animateTo(this.currentFacts().geometry.reduceMotion ? readerMotionReducedFadeParam() :
      readerMotionAnimateParam(fill === 1 ? 'reader.bookmark.pill.add' : 'reader.bookmark.pill.remove', false, finish), (): void => {
      this.pageBookmarkFill = fill;
      this.pageBookmarkTuck = !this.currentFacts().geometry.reduceMotion && fill === 1 ? 1.025 : 1;
    });
  }

  @Builder
  private chapterProgress() {
    ReaderControlChapterProgressCard({
      appScheme: this.appScheme, frosted: this.surfaceMaterial('controlPanel').frosted,
      chapterTitle: this.minimumHost.presentedHomeChapterTitle(),
      titleHeight: this.quickHome.homeMetric('chapterTitleHeight', 34), titleLaneHeight: this.quickHome.chapterTitleLaneHeight(),
      cardHeight: this.quickHome.homeChapterCardHeight(), totalChapters: this.minimumHost.presentedHomeTotalChapters(),
      readableChapterPosition: this.currentFacts().document.readableChapterPosition, menuOccludesActions: this.topBarOwner.menuVisible() || this.currentFacts().geometry.temporary.layer === 'moreMenu',
      previousEnabled: this.quickHome.progressInputEnabled(true) && this.quickHome.canStepChapter(-1),
      nextEnabled: this.quickHome.progressInputEnabled(true) && this.quickHome.canStepChapter(1),
      actionScope: this.motion.controlActionScope(),
      chapterActionsCurrent: (scope: string): boolean => this.motion.controlActionScope() === scope &&
        this.quickHome.progressInputEnabled(true) && !this.topBarOwner.menuVisible() && this.currentFacts().geometry.temporary.layer === '',
      bookmarkLaneHeight: this.quickHome.bookmarkLaneHeight(), bookmarkWidth: this.quickHome.bookmarkPillWidth(), bookmarkHeight: this.quickHome.bookmarkPillHeight(),
      pageBookmarkStatus: this.currentFacts().document.bookmarks.pageStatus, pageBookmarkEnabled: this.currentFacts().document.bookmarks.pageEnabled,
      bookmarkInputEnabled: this.currentFacts().document.bookmarks.pageEnabled && this.quickHome.progressInputEnabled(true),
      quickOrModulePress: $quickOrModulePress, pageBookmarkFill: $pageBookmarkFill, pageBookmarkTuck: $pageBookmarkTuck,
      sessionFontScale: this.currentFacts().geometry.fontScale, reduceMotion: this.currentFacts().geometry.reduceMotion,
      progressPercent: this.quickHome.effectiveProgressPercent(), progressLabelWidth: this.quickHome.homeMetric('percentWidth', 26.23),
      progressLaneHeight: this.quickHome.progressLaneHeight(), progressInputRevision: this.quickHomePaint.progressInputRevision,
      onPreviousChapter: (): void => {
        if (this.quickHome.progressInputEnabled() && this.quickHome.canStepChapter(-1)) {
          this.quickHome.clearCommittedProgress();
          this.onIntent({ kind: 'inputActivity' });
          this.onIntent({ kind: 'previousChapter' });
        }
      },
      onNextChapter: (): void => {
        if (this.quickHome.progressInputEnabled() && this.quickHome.canStepChapter(1)) {
          this.quickHome.clearCommittedProgress();
          this.onIntent({ kind: 'inputActivity' });
          this.onIntent({ kind: 'nextChapter' });
        }
      },
      onBookmarkPress: (event: TouchEvent): void => this.observeQuickOrModulePress(event, 'bookmark',
        this.currentFacts().document.bookmarks.pageEnabled && this.quickHome.progressInputEnabled(true)),
      bookmarkClickHandler: (_scope: string): (() => void) => this.motion.controlActionHandler((): void => {
        if (this.currentFacts().document.bookmarks.pageEnabled && this.quickHome.progressInputEnabled()) this.onIntent({ kind: 'togglePageBookmark' });
      }),
      progressChangeHandler: (revision: number): ((value: number, mode: SliderChangeMode) => void) =>
        this.quickHome.progressChangeHandler(revision),
    });
  }

  @Builder
  private moduleNavBar() {
    ReaderControlModuleNavigation({
      appScheme: this.appScheme, frosted: this.surfaceMaterial('controlPanel').frosted,
      activeModule: this.motion.activeNavigationModule(),
      navHeight: this.minimumHost.baseLayout().contentBudget?.navigationHeightVp ?? this.motion.nativeGeometry().moduleNavH,
      labelHeight: this.minimumHost.baseSelectedMinimumProfile()?.navigationLabelHeight ?? 15,
      hasMeasuredProfile: this.minimumHost.baseSelectedMinimumProfile() !== undefined,
      ttsUnavailable: this.currentFacts().playback.speech.state.status === 'unavailable',
      reduceMotion: this.currentFacts().geometry.reduceMotion, actionEnabled: this.motion.navigationInputEnabled(true),
      actionScope: this.motion.controlActionScope(),
      moduleClickHandler: (module: ReaderControlNavigationModule, _scope: string): (() => void) =>
        this.motion.controlActionHandler((): void => { if (this.motion.navigationInputEnabled()) void this.motion.activateModule(module); }),
    });
  }
}
