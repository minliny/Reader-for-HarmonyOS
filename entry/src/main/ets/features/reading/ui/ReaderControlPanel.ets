import { readerAnimatePress, readerPressPointer } from '../../../ui/foundation/ReaderPressMotion';
import type {
  ReaderControlLocation,
  ReaderControlSessionState,
  ReaderControlTemporaryInputKind,
} from './ReaderControlSessionState';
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
import type { ReaderCustomSurfacePaint, ReaderNavigationPreferences, ReaderSurfaceMaterialRole } from '../../../common/HarmonyCapabilityPolicy';
import { defaultNavigationPreferences, ReaderModalScrimModifier, readerCustomSurfacePaint } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { ReaderControlChapterProgressCard } from './ReaderControlChapterProgressCard';
import { ReaderControlModuleNavigation, type ReaderControlNavigationModule } from './ReaderControlModuleNavigation';
import { readerMotionAnimateParam, readerMotionReducedFadeParam } from '../../../ui/foundation/ReaderMotionPolicy';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import {
  READER_CONTROL_HOME_SECTION_GAP, type ReaderControlBackdropRect, type ReaderControlMotionFrame,
  readerControlHasFullContentSurface, readerControlHasQuickContentSurface,
  type ReaderControlHeaderPaintProfile,
} from './ReaderControlMotionGeometry';
import type { ReaderControlPage } from './ReaderControlHostSession';
import hilog from '@ohos.hilog';
import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import { type ReaderSessionMorphSourceKind } from './ReaderSessionMorphState';
import { TOK_RADIUS_XL } from '../../../ui/foundation/ReaderTokens';
import { ReaderControlLayoutSnapshot, readerControlExtentFits } from './ReaderLayoutGeometry';

import curves from '@ohos.curves';

import {
  createReaderControlFactDelivery, defaultReaderControlIntent, type ReaderControlFactWatch,
  type ReaderControlPanelFacts, type ReaderControlIntentHandler, type ReaderControlPanelFrame,
} from './ReaderControlPanelNativeContract';
import {
  ReaderControlHeaderChrome, ReaderControlHeaderAction, ReaderControlHeaderScene,
} from './ReaderControlHeaderChrome';
import type { UIContext } from '@ohos.arkui.UIContext';
import { ReaderControlTopBar, ReaderControlShortWindowActions, ReaderControlTopBarPaint, ReaderControlTopBarOwner,
  ReaderControlTopBarBack, ReaderControlTopBarActions,
  type ReaderControlTopBarView } from './ReaderControlTopBar';
import {
  ReaderControlQuickHomeActions, ReaderControlBrightnessRail,
  ReaderControlQuickHomeOwner, ReaderControlQuickHomePaint,
} from './ReaderControlQuickHome';
import type { ReaderControlDocumentSnapshot, ReaderControlIntent, ReaderControlIntentResult } from './ReaderControlPanelNativeContract';
import { ReaderControlPanelMotionPaint, ReaderControlPanelRuntimeHost, type ReaderControlPanelRuntimeEnvironment } from './ReaderControlPanelRuntimeHost';
import { ReaderControlPanelMinimumHost, type ReaderControlPanelMinimumView } from './ReaderControlPanelMinimumHost';
import { ReaderControlPanelModuleContent, ReaderControlPanelModuleScene } from './ReaderControlPanelModuleContent';


export type { ReaderControlPage } from './ReaderControlHostSession';

@Component
export struct ReaderControlPanel {
  @ObjectLink @Watch('onPanelFrameChanged') panelFrame: ReaderControlPanelFrame;
  onIntent: ReaderControlIntentHandler = defaultReaderControlIntent;
  private deliveredFrame: ReaderControlPanelFrame | undefined = undefined;
  private readonly factDelivery = createReaderControlFactDelivery();
  private cachedScrimKey: string = '';
  private cachedScrimModifier: ReaderModalScrimModifier | undefined = undefined;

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
    popupMaterial: (): ReaderCustomSurfacePaint => this.surfaceMaterial('popoverMenu'),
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
    surfaceHeight: (): number => this.motion.basePanelHeight(), directSheetVisible: (): boolean => false,
    directSheetClosing: (): boolean => false,
    actionInputEnabled: (): boolean => !this.motion.directSheetVisible() && this.motion.controlActionInputEnabled(),
  }, {
    guard: (action: () => void): (() => void) => this.motion.controlActionHandler(action),
    collapse: (): void => this.motion.collapseControl(),
  });

  private readonly directSheetHeaderScene = new ReaderControlHeaderScene({
    layout: (): ReaderControlLayoutSnapshot => this.minimumHost.directSheetLayout(),
    frame: (): ReaderControlMotionFrame => this.motion.directSheetLayoutFrame(),
    location: (): ReaderControlLocation => this.motion.contentLocation(),
    headerPaint: (): ReaderControlHeaderPaintProfile | undefined => this.minimumHost.selectedMinimumProfile()?.headerPaint,
    scheme: (): string => this.appScheme,
    frostedInner: (): boolean => false,
    surfaceHeight: (): number => this.motion.directSheetHeight(), directSheetVisible: (): boolean => this.motion.directSheetVisible(),
    directSheetClosing: (): boolean => this.motionPaint.directSheetClosing,
    actionInputEnabled: (): boolean => this.motion.controlActionInputEnabled(),
  }, {
    guard: (action: () => void): (() => void) => this.motion.controlActionHandler(action),
    collapse: (): void => this.motion.collapseControl(),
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

  private currentFacts(): ReaderControlPanelFacts {
    return this.factDelivery.active() ?? this.panelFrame;
  }

  private onPanelFrameChanged(): void {
    const previous = this.deliveredFrame;
    const next = this.panelFrame;
    this.deliveredFrame = next;
    if (previous === undefined || previous === next) return;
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
  @StorageProp('readerNavigationAppearancePreferences') private navigationPreferences: ReaderNavigationPreferences =
    defaultNavigationPreferences();
  @Link @Watch('onControlSessionChanged') controlSession: ReaderControlSessionState;
  private currentDirectoryEntries(): LocalReadingTocEntry[] {
    return this.currentFacts().document.catalog.publication?.entriesAt(this.currentFacts().document.catalog.revision) ?? this.currentFacts().document.catalog.defaultEntries;
  }
  @State private pageBookmarkFill: number = 0;
  @State private pageBookmarkTuck: number = 1;

  aboutToAppear(): void {
    this.deliveredFrame = this.panelFrame;
    this.motion.mount();
  }

  aboutToDisappear(): void { this.motion.unmount(); }

  private onControlSessionChanged(): void { this.motion.onControlSessionChanged(); }

  private listSessionKey(): string {
    return `${this.currentFacts().document.source.id}:${this.currentFacts().document.bookTitle}:${this.currentFacts().geometry.openRevision}`;
  }

  private surfaceMaterial(role: ReaderSurfaceMaterialRole): ReaderCustomSurfacePaint {
    return readerCustomSurfacePaint(role, this.navigationPreferences);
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

  @Builder
  private PanelSurface(frame: ReaderControlMotionFrame, direct: boolean) {
    Stack() {
      Stack().width('100%').height('100%').borderRadius(TOK_RADIUS_XL)
        .backgroundColor(this.surfaceMaterial('controlPanel').frosted ? Color.Transparent :
          readerAppColor(direct ? 'app.surface.sheetBacking' : 'TOK_READ_SURFACE', this.appScheme))
        .backgroundEffect(this.surfaceMaterial('controlPanel').frosted ? readerFrostedPanelMaterial(this.appScheme) : undefined)
        .border({ width: 1, color: readerAppColor('app.border.sheetHighlight', this.appScheme) }).clip(true)
    }.id(direct ? 'reader-control-direct-sheet-shell' : 'reader-control-motion-shell')
      .width(frame.shell.width).height(frame.shell.height).position({ x: 0, y: frame.shell.y })
      .borderRadius(TOK_RADIUS_XL).opacity(direct ? 1 : frame.shell.opacity)
      .outline({ width: 1, color: readerAppColor('app.border.sheetOutline', this.appScheme), radius: TOK_RADIUS_XL })
      .shadow(readerFloatingHudShadow(this.appScheme, 'bottom', this.surfaceMaterial('controlPanel').frosted))
      .clip(false).hitTestBehavior(HitTestMode.None)
  }

  @Builder
  private PanelHeader(frame: ReaderControlMotionFrame, direct: boolean) {
    Stack({ alignContent: Alignment.TopStart }) {
      ReaderControlHeaderChrome({ scene: direct ? this.directSheetHeaderScene : this.headerScene })
    }.width(frame.header.width).height(frame.header.height).position({ x: frame.header.x, y: frame.header.y })
      .opacity(direct && this.motion.contentLocation().module === 'replace' ? 1 : frame.header.opacity).zIndex(2)
      .enabled(direct ? this.directSheetActive() : this.dockActive())
      .hitTestBehavior((direct ? this.directSheetActive() : this.dockActive()) &&
        this.currentFacts().geometry.temporary.layer === '' ? HitTestMode.Default : HitTestMode.None)
      .accessibilityLevel(this.currentFacts().geometry.temporary.layer === '' ? 'auto' : 'no-hide-descendants')
    if (direct || !this.motion.directSheetVisible()) {
      ReaderControlHeaderAction({ scene: direct ? this.directSheetHeaderScene : this.headerScene })
    }
  }

  private dockActive(): boolean {
    return !this.motion.directSheetVisible() &&
      (this.motionPaint.visualVisibilityProgress > 0 || this.motionPaint.visualHeldPointerId >= 0);
  }

  private directSheetActive(): boolean {
    return !this.motionPaint.directSheetClosing && this.motionPaint.visualVisibilityProgress > 0;
  }

  @Builder
  private Grip(frame: ReaderControlMotionFrame) {
    Row().width(36).height(4).borderRadius(2).backgroundColor(readerAppColor('TOK_READ_HANDLE', this.appScheme))
      .position({ x: (this.minimumHost.baseLayout().fullPanelWidth - 36) / 2, y: frame.shell.y + 11 })
      .id('reader-control-island-grabber').zIndex(3).hitTestBehavior(HitTestMode.None).accessibilityLevel('no')
  }

  @Builder
  private PanelContent(frame: ReaderControlMotionFrame, direct: boolean) {
    Stack({ alignContent: Alignment.TopStart }) {
      if (direct) {
        this.directSheetControlContent()
      } else {
        Stack({ alignContent: Alignment.TopStart }) { this.controlContent() }
          .translate({ x: this.motion.directSheetVisible() ? 0 : this.motionPaint.moduleMotionX,
            y: this.motion.directSheetVisible() ? 0 : this.motionPaint.moduleMotionY })
          .opacity(this.motion.directSheetVisible() ? 1 : this.motionPaint.moduleMotionOpacity)
      }
    }.width(frame.content.width).height(frame.content.height)
      .position({ x: frame.content.x, y: frame.content.y }).borderRadius(8 + 4 * frame.progress).clip(true)
      .id(direct ? 'reader-control-direct-sheet-content-clip' : 'reader-control-motion-content-clip')
      .opacity(direct ? 1 : frame.content.opacity)
      .enabled((direct ? this.directSheetActive() : this.dockActive()) && this.motion.contentInputEnabled())
      .hitTestBehavior((direct ? this.directSheetActive() : this.dockActive()) ? HitTestMode.Default : HitTestMode.None)
  }

  @Builder
  private ContentFill(frame: ReaderControlMotionFrame, full: boolean) {
    Stack().id(full ? 'reader-control-full-content-surface' : 'reader-control-quick-content-surface')
      .width(full ? frame.contentSurface.width : frame.content.width)
      .height(full ? frame.contentSurface.height : frame.content.height)
      .position({ x: full ? frame.contentSurface.x : frame.content.x, y: full ? frame.contentSurface.y : frame.content.y })
      .attributeModifier(new ReaderPanelFrame(full ? 'reader-full-fill' : 'reader-quick-fill',
        this.appScheme, false, undefined, undefined, this.surfaceMaterial('controlPanel').frosted))
      .opacity(full ? frame.contentSurface.opacity : frame.content.opacity)
      .enabled(false).hitTestBehavior(HitTestMode.None)
  }

  @Builder
  private Dock(frame: ReaderControlMotionFrame) {
    Stack({ alignContent: Alignment.TopStart }) {
      this.PanelSurface(frame, false)
      if (this.motion.baseContentLocation().level === 'secondary') {
        if (frame.progress < .5 && readerControlHasQuickContentSurface(this.motion.baseContentLocation().module)) {
          this.ContentFill(frame, false)
        } else if (readerControlHasFullContentSurface(this.motion.baseContentLocation().module)) {
          this.ContentFill(frame, true)
        }
      }
      this.PanelContent(frame, false)
      this.PanelHeader(frame, false)
      Stack({ alignContent: Alignment.TopStart }) { ReaderControlBrightnessRail({ quick: this.quickHome }) }
        .width(frame.brightness.width).height(frame.brightness.height).position({ x: frame.brightness.x, y: frame.brightness.y })
        .opacity(frame.brightness.opacity).enabled(this.dockActive() && frame.brightness.opacity > 0)
        .hitTestBehavior(this.dockActive() && this.currentFacts().geometry.temporary.layer === '' &&
          frame.brightness.opacity > 0 ? HitTestMode.Default : HitTestMode.None)
      Stack({ alignContent: Alignment.TopStart }) { this.moduleNavBar() }
        .width(frame.navigation.width).height(frame.navigation.height).position({ x: frame.navigation.x, y: frame.navigation.y })
        .opacity(frame.navigation.opacity).enabled(this.dockActive() && frame.navigation.height > 0)
        .accessibilityLevel(!this.topBarOwner.menuVisible() && !this.motion.hasCurrentModalInput() && frame.navigation.opacity > 0 ?
          'auto' : 'no-hide-descendants')
        .hitTestBehavior(this.motion.navigationInputEnabled(true) && frame.navigation.opacity > 0 ?
          HitTestMode.Default : HitTestMode.None)
      this.Grip(frame)
    }.width(this.minimumHost.baseLayout().fullPanelWidth).height(this.motion.basePanelHeight())
      .id('reader-control-motion-dock').renderGroup(!this.surfaceMaterial('controlPanel').frosted && this.motionPaint.visibilityAnimating)
      .customProperty('readerLayoutInvariant', typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD
        ? { role: 'modal-overlay', id: 'reading-controls', active: this.dockActive(),
          intercepts: this.dockActive() && this.currentFacts().geometry.inputEnabled } as LayoutInvariantTag : undefined)
      .customProperty('readerLayoutDebugExcluded', this.motion.directSheetVisible())
      .translate({ y: this.motionPaint.dockTranslateY }).opacity(this.motionPaint.dockOpacity)
      .position({ x: this.motion.baseDockLeft(), y: this.motion.basePresentedDockTop() })
      .onTouch((event: TouchEvent): void => this.motion.onDockPlacementTouch(event))
      .enabled(this.dockActive()).accessibilityLevel(this.motion.directSheetVisible() ? 'no-hide-descendants' : 'auto')
      .hitTestBehavior(this.dockActive() && this.currentFacts().geometry.inputEnabled ? HitTestMode.Transparent : HitTestMode.None)
      .zIndex(2)
  }

  @Builder
  private DirectSheet(frame: ReaderControlMotionFrame) {
    Stack({ alignContent: Alignment.TopStart }) {
      this.PanelSurface(frame, true)
      this.PanelContent(frame, true)
      this.PanelHeader(frame, true)
    }.width(this.minimumHost.directSheetLayout().fullPanelWidth).height(this.motion.directSheetHeight())
      .id('reader-control-direct-sheet-host')
      .renderGroup(!this.surfaceMaterial('controlPanel').frosted && this.motionPaint.visibilityAnimating)
      .customProperty('readerLayoutInvariant', typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD
        ? { role: 'modal-overlay', id: 'reading-direct-sheet', active: this.directSheetActive(),
          intercepts: this.currentFacts().geometry.inputEnabled && this.directSheetActive() } as LayoutInvariantTag : undefined)
      .translate({ x: this.motionPaint.directSheetTranslateX, y: this.motionPaint.dockTranslateY + this.motionPaint.directSheetTranslateY })
      .opacity(this.motionPaint.directSheetOpacity)
      .position({ x: this.motion.directSheetLeft(), y: this.motion.directSheetPresentedTop() })
      .onTouch((event: TouchEvent): void => { event.stopPropagation(); this.motion.onDockPlacementTouch(event); })
      .enabled(this.directSheetActive()).accessibilityLevel(this.directSheetActive() ? 'auto' : 'no-hide-descendants')
      .hitTestBehavior(this.currentFacts().geometry.inputEnabled && this.directSheetActive() ? HitTestMode.Default : HitTestMode.None)
      .zIndex(4)
  }

  @Builder
  private SheetScrim() {
    Stack().width('100%').height('100%').id('reader-control-direct-sheet-scrim')
      .attributeModifier(this.scrimModifier(false))
      .expandSafeArea([SafeAreaType.SYSTEM, SafeAreaType.CUTOUT],
        [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM, SafeAreaEdge.START, SafeAreaEdge.END])
      .opacity(this.motion.directSheetVisible() ? this.motionPaint.directSheetScrimOpacity : this.motion.baseLayoutFrame().progress)
      .onTouch((event: TouchEvent): void => event.stopPropagation()).accessibilityLevel('no').zIndex(this.motion.directSheetVisible() ? 3 : 1)
      .onClick((): void => {
        if (this.motion.directSheetVisible()) this.motion.closeDirectSheet();
        else this.motion.collapseControl();
      })
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      if (this.motionPaint.controlActorsRetained || this.motionPaint.controlPresented || this.currentFacts().launch.sample !== undefined) {
        ReaderControlTopBar({ owner: this.topBarOwner })
        if (this.minimumHost.hasBasePresentation() || !this.motion.directSheetVisible()) {
          this.Dock(this.motion.baseLayoutFrame())
        }
        if (this.motion.directSheetVisible()) {
          this.SheetScrim()
        }
        if (this.motion.directSheetVisible()) {
          this.DirectSheet(this.motion.directSheetLayoutFrame())
        }
      }
      if (this.topBarPaint.presentationId.length > 0) {
        ForEach([this.topBarPaint.presentationId], (id: string): void => {
          ReaderBottomSheet({ visible: this.topBarPaint.visible, specId: 'bookshelf-book-action',
            surfaceWidth: resolveSheetSpec('bookshelf-book-action').maxWidth, scheme: this.appScheme === 'night' ? 'night' : 'day',
            reduceMotion: this.currentFacts().geometry.reduceMotion, nativeId: 'reader-control-more-menu', drainPendingClose: true,
            content: (): void => { this.controlMoreMenu(id); },
            onRequestClose: (): void => { this.topBarOwner.requestCloseMoreSheet(id); },
            onClosed: (): void => { this.topBarOwner.finishMoreSheet(id); },
          })
        }, (id: string): string => id)
      }
    }.visibility(this.currentFacts().geometry.obscured ? Visibility.Hidden : Visibility.Visible)
      .width(this.minimumHost.currentLayout().viewportWidth).height(this.minimumHost.currentLayout().viewportHeight)
      .accessibilityLevel(this.motionPaint.controlPresented || this.currentFacts().launch.sample !== undefined ? 'auto' : 'no-hide-descendants')
      .hitTestBehavior(HitTestMode.Transparent)
      .onAreaChange((_previous: Area, current: Area): void => this.motion.panelAreaChanged(current))
  }

  @Builder
  private controlContent() {
    // Only the business route changes the mounted module. Quick/Full keeps the same tree.
    Stack({ alignContent: Alignment.TopStart }) {
      if (this.minimumHost.hasBasePresentation()) {
        if (this.motion.baseContentLocation().level === 'home') {
          Scroll() { this.homeContent(); }
            .id('reader-control-module-home')
            .width(this.motion.baseLayoutFrame().content.width).height(this.motion.baseLayoutFrame().content.height).edgeEffect(EdgeEffect.None)
            .enableScrollInteraction(!readerControlExtentFits(this.quickHome.homeContentMinimumHeight(), this.motion.baseLayoutFrame().content.height));
        } else {
          // Read the observed launch publication in the render expression so the
          // live source retires with the proxy's ownership update.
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
      previousEnabled: this.quickHome.canStepChapter(-1),
      nextEnabled: this.quickHome.canStepChapter(1),
      actionScope: this.motion.controlActionScope(),
      chapterActionsCurrent: (scope: string): boolean => this.motion.controlActionScope() === scope &&
        this.quickHome.progressInputEnabled(true) && !this.topBarOwner.menuVisible() && this.currentFacts().geometry.temporary.layer === '',
      bookmarkLaneHeight: this.quickHome.bookmarkLaneHeight(), bookmarkWidth: this.quickHome.bookmarkPillWidth(), bookmarkHeight: this.quickHome.bookmarkPillHeight(),
      pageBookmarkStatus: this.currentFacts().document.bookmarks.pageStatus, pageBookmarkEnabled: this.currentFacts().document.bookmarks.pageEnabled,
      bookmarkInputEnabled: this.currentFacts().document.bookmarks.pageEnabled,
      quickOrModulePress: $quickOrModulePress, pageBookmarkFill: $pageBookmarkFill, pageBookmarkTuck: $pageBookmarkTuck,
      sessionFontScale: this.currentFacts().geometry.fontScale, reduceMotion: this.currentFacts().geometry.reduceMotion,
      progressPercent: this.quickHome.effectiveProgressPercent(), progressLabelWidth: this.quickHome.homeMetric('percentWidth', 26.23),
      progressLaneHeight: this.quickHome.progressLaneHeight(), progressInputRevision: this.quickHomePaint.progressInputRevision,
      onPreviousChapter: (): void => {
        if (this.quickHome.progressInputEnabled() && this.quickHome.canStepChapter(-1)) {
          this.onIntent({ kind: 'inputActivity' });
          this.onIntent({ kind: 'previousChapter' });
        }
      },
      onNextChapter: (): void => {
        if (this.quickHome.progressInputEnabled() && this.quickHome.canStepChapter(1)) {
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
      navHeight: this.minimumHost.currentLayout().contentBudget?.navigationHeightVp ?? this.motion.nativeGeometry().moduleNavH,
      labelHeight: this.minimumHost.selectedMinimumProfile()?.navigationLabelHeight ?? 13.889,
      hasMeasuredProfile: this.minimumHost.selectedMinimumProfile() !== undefined,
      ttsUnavailable: this.currentFacts().playback.speech.state.status === 'unavailable',
      reduceMotion: this.currentFacts().geometry.reduceMotion, actionEnabled: true,
      actionScope: this.motion.controlActionScope(),
      moduleClickHandler: (module: ReaderControlNavigationModule, _scope: string): (() => void) =>
        this.motion.controlActionHandler((): void => { if (this.motion.navigationInputEnabled()) void this.motion.activateModule(module); }),
    });
  }
}
