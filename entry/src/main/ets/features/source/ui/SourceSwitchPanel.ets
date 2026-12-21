import { READER_LAYOUT_DEBUG_BUILD, readerLayoutInvariantChanged } from '../../../ui/foundation/ReaderLayoutInvariantSignals';
import type { LayoutInvariantTag } from '../../../ui/layout/LayoutInvariantEvaluator';
import { READER_REDUCED_FADE_MS, READER_SHEET_CLOSE_MS } from '../../../ui/foundation/ProductMotionTiming';
import type { SourceSwitchPresentation } from '../presentation/SourceSwitchPresentation';
import { motionAnimateParam } from '../../../ui/foundation/MotionSpec';
import { readerMotionAnimateParam, readerMotionReducedFadeParam } from '../../../ui/foundation/ReaderMotionPolicy';
import { resolveDrawerSpec } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import { defaultNavigationPreferences, ReaderModalScrimModifier } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import type { ReaderNavigationPreferences } from '../../../common/HarmonyCapabilityPolicy';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import type { SourceSwitchCandidate } from '../../../common/SourceSwitchContracts';
import { dispatchSourceSwitchAction, resolveSourceSwitchActions, type SourceSwitchActionCallbacks, type SourceSwitchActionDecision, type SourceSwitchPanelState } from '../../../common/SourceSwitchPresentationState';
import { discoverySkippedEmptyTitle, discoverySkippedSummary, type DiscoverySkippedSource } from '../../../common/DiscoverySkippedSources';
import { bookSearchDuration as sourceSwitchSearchLatency } from '../../../app/library/BookSearchTiming';
import { readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { ReaderSymbolIcon } from '../../../ui/foundation/ReaderSymbolIcon';
import { readerScaledControlHeight } from '../../../ui/foundation/ReaderSurfaceResolvers';
import { readerUnionTouchRegion } from '../../../ui/controls/ReaderActionAccessibility';
import { ReaderBoundedSurface } from '../../../ui/surfaces/ReaderBoundedSurface';
import { readerKeyboardHostBottom } from '../../../ui/layout/ReaderKeyboardGeometry';
import { readerPageAreaLength } from '../../../ui/layout/ReaderPageShell';
import { ReaderArrayDataSource } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { ReaderRectVp, readerInteractiveSafeBottom, readerInteractiveSafeLeft, readerInteractiveSafeRight,
  readerStableInteractiveSafeTop } from '../../../ui/foundation/ReaderWindowMetrics';
import { readerIsExpandedWidth } from '../../../ui/foundation/ReaderWidthClass';
import { ReaderDelayedRowPress, readerAnimatePress, readerPressAnimation, readerPressOpacity, readerPressScale,
  ReaderPressTarget, readerPressTarget } from '../../../ui/foundation/ReaderPressMotion';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import {
  TYPE_SOURCE_SWITCH_NOVEL_ACTION,
  TYPE_SOURCE_SWITCH_NOVEL_BOOK_TITLE,
  TYPE_SOURCE_SWITCH_NOVEL_CAPTION,
  TYPE_SOURCE_SWITCH_NOVEL_CHAPTER,
  TYPE_SOURCE_SWITCH_NOVEL_METADATA,
  TYPE_SOURCE_SWITCH_NOVEL_NAME,
  TYPE_SOURCE_SWITCH_NOVEL_LATENCY,
  readerLineHeightFp,
} from '../../../ui/foundation/ReaderTypography';
import { bookCoverDisplayUrl } from '../../../app/library/BookCoverDisplay';
import { BookCoverFailureCache } from '../../../app/library/BookCoverFailureCache';
import { NoCoverCover } from '../../../ui/patterns/NoCoverCover';
import { SOURCE_SWITCH_VISUAL } from '../../../ui/patterns/SourceSwitchVisual';
import { ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import { sourceSwitchCandidateKey } from '../../../common/SourceSwitchContracts';
import { stabilizeSourceSwitchOrder } from '../application/SourceSwitchHost';
import { SourceSwitchProgress } from './SourceSwitchProgress';
import { sourceSwitchCandidateMatches, sourceSwitchNovelChapter, sourceSwitchNovelDrawerHeight, sourceSwitchNovelLatency,
  sourceSwitchNovelFilterRowHeight, sourceSwitchNovelToolbarHeight, sourceSwitchNovelRowHeight, sourceSwitchOrderByChapter, sourceSwitchOrderByLatency } from './SourceSwitchNovelPresentation';
import { ReaderPostLayoutFrame } from '../../../ui/layout/ReaderPostLayoutFrame';
import { FrameCallback, LengthMetrics } from '@kit.ArkUI';

// Book metadata and the filter/status block stay in the same two list slots.
const CANDIDATE_START = 2;
const INSPECT_ORDER_FREEZE_MS = 800;

class SourceSwitchSurfaceFrame extends FrameCallback {
  private readonly action: () => void;
  constructor(action: () => void) { super(); this.action = action; }
  onFrame(_time: number): void { this.action(); }
  onIdle(_remaining: number): void {}
}

interface SourceSwitchScopeRef {
  scopeId: number;
  attachment: number;
}

interface SourceSwitchSortPillParams {
  scope: SourceSwitchScopeRef;
  label: string;
  latest: boolean;
}

interface SourceSwitchCandidateRef {
  source: SourceSwitchCandidate;
}

interface SourceSwitchRow {
  source: SourceSwitchCandidate;
  latency: number | undefined;
}

/** Shared modal carrier for the detail and retained reader source picker. */
@Component
export struct SourceSwitchPanel {
  @StorageProp('readerSystemFontScale') @Watch('preserveCandidate') private fontScale: number = 1;
  @State private drawerBounds: ReaderRectVp = new ReaderRectVp();
  private readonly listScroller = new Scroller();
  private firstVisible: number = 0;
  private scrolling: boolean = false;
  private touching: boolean = false;
  private inspectFreezeUntil: number = 0;
  private inspectFlushTimer: number | undefined = undefined;
  private frozenOrderKeys: string[] = [];
  private pendingReorder: boolean = false;
  private anchorRevision: number = 0;
  private scheduledAnchor: number = -1;
  @StorageProp('readerAppScheme') private appThemeScheme: string = 'day';
  @StorageProp('readerWindowMetricsRevision') @Watch('preserveCandidate') private metricsRevision: number = 0;
  @StorageProp('readerNavigationAppearancePreferences') private appearancePreferences: ReaderNavigationPreferences =
    defaultNavigationPreferences();
  @StorageProp('readerAppForeground') @Watch('resetPress') private appForeground: boolean = true;
  @Prop @Watch('surfaceChanged') scopeId: number = 0;
  @Prop @Watch('surfaceChanged') showing: boolean = true;
  surface: SourceSwitchPresentation | undefined = undefined;
  @State private attachment: number = 0;
  private attachedScope: number = -1;
  private attachedSurface: SourceSwitchPresentation | undefined = undefined;
  private surfaceRevision: number = 0;
  private drawerGeneration: number = 0;
  @Prop @Watch('refreshRows') state: SourceSwitchPanelState;
  @Prop actionDecision: SourceSwitchActionDecision | undefined = undefined;
  @State private query: string = '';
  @State private latestFirst: boolean = false;
  private readonly rows = new ReaderArrayDataSource<SourceSwitchRow>();
  @Prop currentSourceId: string = '';
  @Prop bookTitle: string = '';
  @Prop author: string = '';
  @Prop @Watch('resetCover') coverUrl: string = '';
  @State private coverFailed: boolean = false;
  @State private failedCoverUrls: string[] = BookCoverFailureCache.snapshotUrls();
  @State private pressed: string = '';
  @State private press: ReaderPressTarget | undefined = undefined;
  private readonly rowPress = new ReaderDelayedRowPress((id: string): void => {
    readerAnimatePress(this.getUIContext(), this.reduceMotion, (): void => { this.pressed = id; });
  });
  @Prop currentSourceName: string = '';
  @Prop latestChapterTitle: string = '';
  @Prop currentChapterTitle: string = '';
  @Prop contentKind: string = 'text';
  @Prop reduceMotion: boolean = false;
  @Prop consumeTopInset: boolean = true;
  @Prop allowCancelWhileSwitching: boolean = false;
  @Prop keepProgressInDrawer: boolean = false;
  @Prop @Watch('resetPress') interactive: boolean = true;
  private mounted: boolean = false;
  onStop: (scopeId: number) => void = (_scopeId: number): void => {};
  onClose: (scopeId: number) => void = (_scopeId: number): void => {};
  onRetry: (scopeId: number) => void = (_scopeId: number): void => {};
  onRefresh: (scopeId: number) => void = (_scopeId: number): void => {};
  onSelectCandidate: (candidate: SourceSwitchCandidate, scopeId: number) => void =
    (_candidate: SourceSwitchCandidate, _scopeId: number): void => {};
  onRollback: (scopeId: number) => void = (_scopeId: number): void => {};

  aboutToAppear(): void { this.mounted = true; this.surfaceChanged(); this.refreshRows(); }
  aboutToDisappear(): void {
    this.mounted = false;
    ++this.anchorRevision;
    this.resetOrderFreeze();
    this.resetPress();
    this.surfaceRevision += 1;
    const surface = this.attachedSurface, attachment = this.attachment, scope = this.attachedScope;
    this.postSurfaceAction((): void => surface?.detachSurface(attachment, scope));
  }
  private resetPress(): void {
    this.rowPress.cancel();
    this.press = undefined;
  }

  private surfaceChanged(): void {
    this.retireDrawer();
    this.resetPress();
    if (!this.mounted || this.surface === undefined) return;
    const revision = ++this.surfaceRevision, surface = this.surface;
    const scope = this.scopeId, showing = this.showing;
    // This child can receive Props while its ObjectLink parent renders. The
    // Presentation publishes surface receipts observed by that parent.
    this.postSurfaceAction((): void => {
      if (!this.mounted || revision !== this.surfaceRevision || surface !== this.surface ||
        scope !== this.scopeId || showing !== this.showing) return;
      this.applySurfaceChanged();
      if (typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD) readerLayoutInvariantChanged();
    });
  }
  private postSurfaceAction(action: () => void): void {
    try { this.getUIContext().postFrameCallback(new SourceSwitchSurfaceFrame(action)); }
    catch (_) { setTimeout(action, 0); }
  }
  private applySurfaceChanged(): void {
    const surface = this.surface;
    if (surface === undefined) return;
    if (this.showing) {
      if (surface !== this.attachedSurface || surface.surfaceClosing || !surface.surfaceIsCurrent(this.attachment, this.scopeId)) {
        this.attachedSurface?.detachSurface(this.attachment, this.attachedScope);
        this.attachedScope = this.scopeId;
        this.attachedSurface = surface;
        this.attachment = surface.attachSurface(this.scopeId);
      }
    } else this.attachedSurface?.hideSurface(this.attachment, this.attachedScope);
  }

  private acceptsInput(): boolean {
    return this.showing && this.interactive && this.appForeground && (this.surface === undefined ||
      this.surface === this.attachedSurface && this.surface.surfaceIsCurrent(this.attachment, this.scopeId));
  }

  private isCurrent(scopeId: number): boolean {
    return this.mounted && this.acceptsInput() && scopeId === this.scopeId;
  }

  private drawerUsesNativeMaterial(): boolean {
    return false;
  }

  build() {
    ForEach(this.attachment > 0 ? [this.attachment] : [], (attachment: number): void => {
      this.panel({ scopeId: this.scopeId, attachment });
    }, (attachment: number): string => attachment.toString());
  }

  private progressSourceName(): string {
    if (this.state.kind === 'switching' && this.surface?.namedCandidate?.sourceId === this.state.targetSourceId) {
      return this.surface.namedCandidate.sourceName || this.surface.namedCandidate.sourceId;
    }
    return this.currentSourceName;
  }

  private progressFocusId(scopeId: number, attachment: number): string {
    return `reader-source-progress:${scopeId}:${attachment}:0`;
  }

  private canDismissPicker(): boolean {
    return this.state.kind !== 'switching' || this.allowCancelWhileSwitching;
  }

  @Builder
  private panel($$: SourceSwitchScopeRef) {
    Stack({ alignContent: this.sideDrawer() ? Alignment.End : Alignment.Bottom }) {
      if (this.showing) {
      Stack()
        .width('100%')
        .height('100%')
        .attributeModifier(new ReaderModalScrimModifier(this.appearancePreferences, this.appThemeScheme,
          readerAppColor(resolveDrawerSpec('source-switch-drawer').scrimRole, this.appThemeScheme), this.drawerUsesNativeMaterial()))
        .expandSafeArea([SafeAreaType.SYSTEM, SafeAreaType.CUTOUT],
          [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM, SafeAreaEdge.START, SafeAreaEdge.END])
        .accessibilityLevel('no')
        .transition(TransitionEffect.OPACITY.animation(this.reduceMotion ?
          readerMotionReducedFadeParam() : motionAnimateParam('app.sheet.scrim')),
          (transitionIn: boolean): void => this.surface?.surfaceTransitionFinished($$.attachment, $$.scopeId, 'scrim', transitionIn))
        .onAppear((): void => this.surface?.surfacePartAppeared($$.attachment, $$.scopeId, 'scrim'))
        .onDisAppear((): void => this.surface?.surfacePartDisappeared($$.attachment, $$.scopeId, 'scrim'))
        .onClick((): void => { if (this.isCurrent($$.scopeId) && this.canDismissPicker()) this.onClose($$.scopeId); });
      }
      if (this.showing && this.state.kind === 'switching' && !this.keepProgressInDrawer) {
        SourceSwitchProgress({
          sourceName: this.progressSourceName(), active: this.interactive && this.appForeground,
          chapterTitle: this.currentChapterTitle,
          reduceMotion: this.reduceMotion,
          allowCancel: this.allowCancelWhileSwitching,
          topInset: this.consumeTopInset ? readerStableInteractiveSafeTop(ReaderWindowCoordinator.metrics()) : 0,
          bottomInset: readerInteractiveSafeBottom(ReaderWindowCoordinator.metrics()),
          focusId: this.progressFocusId($$.scopeId, $$.attachment),
          onFocusReady: (): void => {
            const target = this.allowCancelWhileSwitching
              ? this.progressFocusId($$.scopeId, $$.attachment)
              : `${this.progressFocusId($$.scopeId, $$.attachment)}:status`;
            this.surface?.focusSurfaceAction($$.attachment, $$.scopeId, target, (): boolean => this.isCurrent($$.scopeId));
          },
          onCancel: (): void => { if (this.isCurrent($$.scopeId)) this.onClose($$.scopeId); },
        }).transition(TransitionEffect.OPACITY.animation(readerMotionAnimateParam('app.sheet.close', this.reduceMotion)),
          (entering: boolean): void => this.surface?.surfaceTransitionFinished($$.attachment, $$.scopeId, 'progress', entering))
          .onAppear((): void => this.surface?.surfacePartAppeared($$.attachment, $$.scopeId, 'progress'))
          .onDisAppear((): void => this.surface?.surfacePartDisappeared($$.attachment, $$.scopeId, 'progress'));
      } else if (this.showing) {
        ReaderBoundedSurface({ specId: 'source-switch-drawer', surfaceWidth: this.drawerWidth(),
          surfaceHeight: this.drawerHeight(), placement: this.sideDrawer() ? 'side' : 'bottom',
          body: (): void => { this.drawer($$); } })
          .transition(this.reduceMotion ? TransitionEffect.OPACITY.animation(readerMotionReducedFadeParam()) :
            TransitionEffect.asymmetric(
              TransitionEffect.move(this.sideDrawer() ? TransitionEdge.END : TransitionEdge.BOTTOM).animation(motionAnimateParam('app.sheet.open')),
              TransitionEffect.move(this.sideDrawer() ? TransitionEdge.END : TransitionEdge.BOTTOM).animation(motionAnimateParam('app.sheet.close'))),
            (entering: boolean): void => this.surface?.surfaceTransitionFinished($$.attachment, $$.scopeId, 'drawer', entering))
          .onAppear((): void => this.surface?.surfacePartAppeared($$.attachment, $$.scopeId, 'drawer'))
          .onDisAppear((): void => this.surface?.surfacePartDisappeared($$.attachment, $$.scopeId, 'drawer'));
      }
    }.width('100%').height('100%')
      .focusScopeId(`reader-source-scope:${$$.scopeId}:${$$.attachment}`, true, false)
      .customProperty('readerLayoutInvariant', typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD
        ? { role: 'modal-overlay', id: 'source-switch', active: this.showing,
          expectsModalControl: this.state.kind !== 'switching' || this.keepProgressInDrawer && this.canDismissPicker(),
          intercepts: this.acceptsInput(), closeDurationMs: this.reduceMotion ? READER_REDUCED_FADE_MS : READER_SHEET_CLOSE_MS } as LayoutInvariantTag : undefined)
      .accessibilityLevel(this.acceptsInput() ? 'auto' : 'no-hide-descendants')
      .hitTestBehavior(this.acceptsInput() ? HitTestMode.Default : HitTestMode.None);
  }

  private sideDrawer(): boolean {
    this.metricsRevision;
    return readerIsExpandedWidth(ReaderWindowCoordinator.metrics().windowRect.width);
  }

  private drawerWidth(): number {
    this.metricsRevision;
    const width = ReaderWindowCoordinator.metrics().windowRect.width;
    return this.sideDrawer() ? Math.min(376, width) : width;
  }

  private drawerHeight(): number {
    this.metricsRevision;
    const metrics = ReaderWindowCoordinator.metrics();
    return sourceSwitchNovelDrawerHeight(metrics.windowRect.height,
      this.consumeTopInset ? readerStableInteractiveSafeTop(metrics) : 0, this.sideDrawer());
  }

  private retireDrawer(): void {
    ++this.drawerGeneration;
    this.resetViewport();
    if (this.drawerBounds.height > 0) this.drawerBounds = new ReaderRectVp();
  }

  private resetViewport(): void {
    ++this.anchorRevision;
    this.firstVisible = 0;
    this.scrolling = false;
    this.resetOrderFreeze();
  }

  private clearInspectFlushTimer(): void {
    if (this.inspectFlushTimer !== undefined) {
      clearTimeout(this.inspectFlushTimer);
      this.inspectFlushTimer = undefined;
    }
  }

  private resetOrderFreeze(): void {
    this.clearInspectFlushTimer();
    this.touching = false;
    this.inspectFreezeUntil = 0;
    this.frozenOrderKeys = [];
    this.pendingReorder = false;
  }

  private isOrderFrozen(): boolean {
    return this.touching || this.scrolling || Date.now() < this.inspectFreezeUntil;
  }

  private beginTouchFreeze(): void {
    this.clearInspectFlushTimer();
    this.touching = true;
  }

  private beginScrollFreeze(): void {
    this.clearInspectFlushTimer();
    this.scrolling = true;
  }

  private scheduleInspectFlush(): void {
    this.clearInspectFlushTimer();
    this.inspectFreezeUntil = Date.now() + INSPECT_ORDER_FREEZE_MS;
    this.inspectFlushTimer = setTimeout((): void => {
      this.inspectFlushTimer = undefined;
      if (!this.mounted || !this.showing || this.state.kind !== 'candidates' || this.isOrderFrozen()) return;
      if (this.pendingReorder) {
        this.pendingReorder = false;
        this.refreshRows();
      }
    }, INSPECT_ORDER_FREEZE_MS);
  }

  private endTouchFreeze(): void {
    this.touching = false;
    if (!this.scrolling) this.scheduleInspectFlush();
  }

  private endScrollFreeze(): void {
    this.scrolling = false;
    if (!this.touching) this.scheduleInspectFlush();
  }

  // A stable prefix keeps the filter mounted. Preserve the actual candidate
  // across reflow, not its old index in a still-streaming result set.
  private preserveCandidate(): void {
    // A window update can invalidate both prefix heights in the same frame.
    // Retain the first (pre-layout) sample until it is consumed or cancelled.
    if (this.scheduledAnchor === this.anchorRevision) return;
    const scope = this.scopeId, attachment = this.attachment;
    const revision = ++this.anchorRevision;
    const first = this.firstVisible;
    if (!this.isCurrent(scope) || this.scrolling || first < CANDIDATE_START ||
      first >= CANDIDATE_START + this.rows.totalCount()) return;
    const source = this.rows.getData(first - CANDIDATE_START).source;
    const key = sourceSwitchCandidateKey(source.sourceId, source.bookUrl);
    try {
      const rect = this.listScroller.getItemRect(first);
      if (!Number.isFinite(rect.y) || !Number.isFinite(rect.height) || rect.height <= 0) return;
      const fraction = Math.max(0, Math.min(1, -rect.y / rect.height));
      const ui = this.getUIContext();
      this.scheduledAnchor = revision;
      ui.postFrameCallback(new ReaderPostLayoutFrame(ui, (): void => {
        if (revision !== this.anchorRevision) return;
        this.scheduledAnchor = -1;
        if (!this.isCurrent(scope) || this.attachment !== attachment || this.scrolling || this.state.kind !== 'candidates') return;
        for (let index = 0; index < this.rows.totalCount(); index++) {
          const item = this.rows.getData(index).source;
          if (sourceSwitchCandidateKey(item.sourceId, item.bookUrl) !== key) continue;
          try {
            const target = CANDIDATE_START + index;
            const height = this.listScroller.getItemRect(target).height || sourceSwitchNovelRowHeight(this.fontScale);
            const offset = Math.min(fraction * height, Math.max(0, height - 1));
            this.listScroller.scrollToIndex(target, false, ScrollAlign.START, { extraOffset: LengthMetrics.vp(offset) });
          } catch (_) { /* The native list may have detached during the transition. */ }
          return;
        }
      }));
    } catch (_) { this.scheduledAnchor = -1; }
  }

  // A retained node may keep its last rectangle until the next layout pass.
  // Retired nodes and pre-resize callbacks cannot publish new measurements.
  private drawerAreaHandler(scope: SourceSwitchScopeRef, prefix: boolean): (previous: Area, next: Area) => void {
    const scopeId = scope.scopeId, attachment = scope.attachment, generation = this.drawerGeneration;
    const revision = this.metricsRevision, scale = this.fontScale;
    return (previous: Area, next: Area): void => {
      if (!this.mounted || !this.showing || this.state.kind === 'switching' || scopeId !== this.scopeId ||
        generation !== this.drawerGeneration || attachment !== this.attachment || revision !== this.metricsRevision ||
        scale !== this.fontScale || this.attachedSurface !== this.surface ||
        this.surface?.surfaceClosing === true || this.surface?.surfaceIsCurrent(attachment, scopeId) !== true) return;
      if (!prefix) {
        this.recordDrawer(next);
        return;
      }
      const oldHeight = readerPageAreaLength(previous.height), height = readerPageAreaLength(next.height);
      if (oldHeight > 0 && height > 0 && oldHeight !== height) this.preserveCandidate();
    };
  }

  private recordDrawer(area: Area): void {
    const left = readerPageAreaLength(area.globalPosition.x);
    const top = readerPageAreaLength(area.globalPosition.y);
    const width = readerPageAreaLength(area.width);
    const height = readerPageAreaLength(area.height);
    const old = this.drawerBounds;
    if (Number.isFinite(left) && Number.isFinite(top) && Number.isFinite(width) && Number.isFinite(height) &&
      width > 0 && height > 0 &&
      (left !== old.left || top !== old.top || width !== old.width || height !== old.height)) {
      this.drawerBounds = new ReaderRectVp(left, top, width, height);
    }
  }

  private drawerBottom(): number {
    this.metricsRevision;
    const metrics = ReaderWindowCoordinator.metrics();
    const rect = this.drawerBounds;
    const safe = readerInteractiveSafeBottom(metrics);
    if (rect.height <= 0) return safe + 12;
    // ArkUI may already have resized or translated the host for the keyboard.
    const visible = readerKeyboardHostBottom(metrics, rect.top, rect.height, rect.left, rect.width);
    return Math.max(safe, rect.height - visible) + 12;
  }

  private refreshHeight(): number {
    return readerScaledControlHeight(32, SOURCE_SWITCH_VISUAL.discoveryActionLineHeight, this.fontScale);
  }

  private filterHeight(): number {
    return sourceSwitchNovelFilterRowHeight(this.fontScale);
  }

  private sortHeight(): number {
    return readerScaledControlHeight(22, 16, this.fontScale);
  }

  private resetCover(): void {
    this.coverFailed = false;
    this.failedCoverUrls = BookCoverFailureCache.snapshotUrls();
  }

  private displayCoverUrl(): string | undefined {
    const url = bookCoverDisplayUrl(this.coverUrl);
    if (url === undefined || this.coverFailed || this.failedCoverUrls.includes(url)) return undefined;
    return url;
  }

  private coverFailure(attachment: number, scopeId: number): () => void {
    const url = this.coverUrl;
    return (): void => {
      const displayUrl = bookCoverDisplayUrl(url);
      if (displayUrl !== undefined) BookCoverFailureCache.recordFailure(displayUrl);
      if (this.isCurrent(scopeId) && this.attachment === attachment && this.coverUrl === url) {
        this.coverFailed = true;
        this.failedCoverUrls = BookCoverFailureCache.snapshotUrls();
      }
    };
  }

  private currentActions(): SourceSwitchActionDecision {
    return this.actionDecision ?? resolveSourceSwitchActions({ state: this.state });
  }

  private actionCallbacks(): SourceSwitchActionCallbacks {
    return {
      onStop: this.onStop,
      onRefresh: (scopeId: number): void => {
        this.resetOrderFreeze();
        this.onRefresh(scopeId);
      },
      onRetry: this.onRetry,
    };
  }

  private isSweeping(): boolean {
    return this.currentActions().header === 'stop';
  }

  private candidateRows(): SourceSwitchCandidate[] {
    if (this.state.kind !== 'candidates') return [];
    const matching = this.state.candidates.filter((row: SourceSwitchCandidate): boolean => sourceSwitchCandidateMatches(row, this.query));
    return this.latestFirst ? sourceSwitchOrderByChapter(matching, this.state.allowCachedLatency) :
      sourceSwitchOrderByLatency(matching, this.state.allowCachedLatency);
  }

  private refreshRows(): void {
    if (this.state.kind === 'switching') this.retireDrawer();
    else if (this.state.kind !== 'candidates') this.resetViewport();
    const allowCachedLatency = this.state.kind === 'candidates' && this.state.allowCachedLatency === true;
    const sorted = this.candidateRows().filter((source: SourceSwitchCandidate): boolean => source.isCurrent !== true);
    const sortedKeys = sorted.map((source: SourceSwitchCandidate): string =>
      sourceSwitchCandidateKey(source.sourceId, source.bookUrl));
    const frozen = this.mounted && this.attachment !== 0 && this.showing &&
      this.state.kind === 'candidates' && this.isOrderFrozen();
    const orderedKeys = stabilizeSourceSwitchOrder(sortedKeys, this.frozenOrderKeys, frozen);
    this.frozenOrderKeys = orderedKeys;
    this.pendingReorder = frozen && orderedKeys.some((key: string, index: number): boolean => key !== sortedKeys[index]);
    const byKey = new Map<string, SourceSwitchCandidate>();
    for (const source of sorted) {
      byKey.set(sourceSwitchCandidateKey(source.sourceId, source.bookUrl), source);
    }
    const rows: SourceSwitchRow[] = [];
    for (const key of orderedKeys) {
      const source = byKey.get(key);
      if (source !== undefined) {
        rows.push({ source, latency: sourceSwitchSearchLatency(source, allowCachedLatency) });
      }
    }
    const applySync = (): void => {
      this.rows.syncRows(rows, (row: SourceSwitchRow): string =>
        sourceSwitchCandidateKey(row.source.sourceId, row.source.bookUrl),
        (prev: SourceSwitchRow, next: SourceSwitchRow): boolean => prev.latency !== next.latency ||
          prev.source.sourceName !== next.source.sourceName || prev.source.sourceVersion !== next.source.sourceVersion ||
          prev.source.latestChapterTitle !== next.source.latestChapterTitle);
    };
    if (!this.mounted || this.attachment === 0 || !this.showing || this.state.kind !== 'candidates') {
      if (!this.showing || this.state.kind === 'switching') this.resetPress();
      else this.rowPress.cancel();
      applySync();
      return;
    }
    // Keep the List and its scroller mounted while the projected candidates change.
    this.getUIContext().animateTo(readerMotionAnimateParam('source.switch.list.update', this.reduceMotion), applySync);
  }

  private discoveryCandidateCount(): number {
    if (this.state.kind !== 'candidates') return 0;
    return this.candidateRows().filter((row: SourceSwitchCandidate): boolean => row.isCurrent !== true).length;
  }

  private skippedSources(): readonly DiscoverySkippedSource[] {
    if (this.state.kind === 'candidates' || this.state.kind === 'empty') return this.state.skippedSources ?? [];
    return [];
  }

  private skippedSummary(): string {
    return discoverySkippedSummary(this.skippedSources());
  }

  private currentCandidate(): SourceSwitchCandidate | undefined {
    if (this.state.kind !== 'candidates') return undefined;
    return this.state.candidates.find((row: SourceSwitchCandidate): boolean => row.isCurrent === true);
  }

  private narrowDrawer(): boolean {
    return this.drawerWidth() < SOURCE_SWITCH_VISUAL.narrowWidthThreshold;
  }

  private latencyText(source: SourceSwitchCandidate): string {
    return sourceSwitchNovelLatency(source, this.state.kind === 'candidates' && this.state.allowCachedLatency === true);
  }

  private latencySlow(source: SourceSwitchCandidate): boolean {
    const ms = sourceSwitchSearchLatency(source, this.state.kind === 'candidates' && this.state.allowCachedLatency === true);
    return ms !== undefined && ms >= 2500;
  }

  @Builder
  private sortPill($$: SourceSwitchSortPillParams) {
    Button({ type: ButtonType.Capsule, stateEffect: false }) {
      Text($$.label)
        .fontFamily(TYPE_SOURCE_SWITCH_NOVEL_METADATA.fontFamily)
        .fontWeight(this.latestFirst === $$.latest ? FontWeight.Medium : FontWeight.Regular)
        .fontSize(12).lineHeight('16fp')
        .fontColor(readerAppColor(this.latestFirst === $$.latest ? 'TOK_GREEN' : 'TOK_MUTED', this.appThemeScheme))
        .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
    }
    .controlSize(this.sortHeight() < 44 ? ControlSize.SMALL : ControlSize.NORMAL)
    .height(this.sortHeight()).constraintSize({ minWidth: 44 }).padding({ left: 9, right: 9 })
    .responseRegion(readerUnionTouchRegion('100%', this.sortHeight()))
    .attributeModifier(new ReaderPressFeedback(readerAppColor(this.latestFirst === $$.latest ?
      'TOK_PRIMARY_SOFT' : 'app.surface.transparent', this.appThemeScheme), this.appThemeScheme,
      'native', 'native',
      this.isCurrent($$.scope.scopeId), this.press?.key === $$.label, false))
    .scale(readerPressScale(this.press?.key === $$.label, this.reduceMotion))
    .opacity(readerPressOpacity(this.press?.key === $$.label, this.reduceMotion))
    .animation(readerPressAnimation(this.reduceMotion))
    .accessibilitySelected(this.latestFirst === $$.latest)
    .hitTestBehavior(this.isCurrent($$.scope.scopeId) ? HitTestMode.Default : HitTestMode.None)
    .onTouch((event: TouchEvent): void => {
      this.press = readerPressTarget(event, this.press, $$.label, this.isCurrent($$.scope.scopeId));
    })
    .onClick((): void => {
      if (this.isCurrent($$.scope.scopeId)) {
        ++this.anchorRevision;
        this.resetOrderFreeze();
        this.latestFirst = $$.latest;
        this.refreshRows();
      }
    });
  }

  @Builder
  private drawerHeading($$: SourceSwitchScopeRef) {
    Row({ space: 6 }) {
      Text('更换书源')
        .id(`reader-source-heading:${$$.scopeId}:${$$.attachment}:0`)
        .fontFamily(TYPE_SOURCE_SWITCH_NOVEL_BOOK_TITLE.fontFamily)
        .fontWeight(TYPE_SOURCE_SWITCH_NOVEL_BOOK_TITLE.fontWeight)
        .fontSize(TYPE_SOURCE_SWITCH_NOVEL_BOOK_TITLE.fontSizeFp)
        .lineHeight(readerLineHeightFp(TYPE_SOURCE_SWITCH_NOVEL_BOOK_TITLE.lineHeightFp, TYPE_SOURCE_SWITCH_NOVEL_BOOK_TITLE.fontSizeFp))
        .fontColor(readerAppColor('TOK_INK', this.appThemeScheme))
        .layoutWeight(1).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });

      Button({ type: ButtonType.Normal, stateEffect: false }) {
        Row({ space: 4 }) {
          ReaderSymbolIcon({
            symbol: readerUiSymbol(this.currentActions().header === 'stop' ? 'close' : 'refresh'), iconSize: 12,
            iconColor: readerAppColor('TOK_GREEN', this.appThemeScheme),
          });
          Text(this.currentActions().headerLabel)
            .fontFamily(TYPE_SOURCE_SWITCH_NOVEL_ACTION.fontFamily)
            .fontWeight(TYPE_SOURCE_SWITCH_NOVEL_ACTION.fontWeight)
            .fontSize(TYPE_SOURCE_SWITCH_NOVEL_ACTION.fontSizeFp)
            .lineHeight(readerLineHeightFp(TYPE_SOURCE_SWITCH_NOVEL_ACTION.lineHeightFp, TYPE_SOURCE_SWITCH_NOVEL_ACTION.fontSizeFp))
            .fontColor(readerAppColor('TOK_GREEN', this.appThemeScheme))
            .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
        }.alignItems(VerticalAlign.Center);
      }
      .controlSize(this.refreshHeight() < 44 ? ControlSize.SMALL : ControlSize.NORMAL)
      .height(this.refreshHeight()).constraintSize({ minWidth: Math.max(44, this.refreshHeight()) })
      .id(`reader-source-discovery-action:${$$.scopeId}:${$$.attachment}:0`)
      .accessibilityText(this.currentActions().headerLabel)
      .padding({ left: 10, right: 10 })
      .enabled(this.currentActions().headerEnabled)
      .responseRegion(readerUnionTouchRegion('100%', this.refreshHeight()))
      .attributeModifier(new ReaderPressFeedback(readerAppColor('TOK_PRIMARY_SOFT', this.appThemeScheme),
        this.appThemeScheme, this.refreshHeight() / 2, this.refreshHeight() / 2,
        this.isCurrent($$.scopeId) && this.currentActions().headerEnabled, this.press?.key === 'sweep', false))
      .scale(readerPressScale(this.press?.key === 'sweep', this.reduceMotion))
      .opacity(readerPressOpacity(this.press?.key === 'sweep', this.reduceMotion))
      .animation(readerPressAnimation(this.reduceMotion))
      .onTouch((event: TouchEvent): void => {
        this.press = readerPressTarget(event, this.press, 'sweep', this.isCurrent($$.scopeId) && this.currentActions().headerEnabled);
      })
      .hitTestBehavior(this.isCurrent($$.scopeId) ? HitTestMode.Default : HitTestMode.None)
      .onClick((): void => {
        if (!this.isCurrent($$.scopeId)) return;
        dispatchSourceSwitchAction(this.currentActions().header, $$.scopeId, this.actionCallbacks());
      });

      Button({ type: ButtonType.Circle, stateEffect: false }) {
        ReaderSymbolIcon({
          symbol: readerUiSymbol('close'), iconSize: 18,
          iconColor: readerAppColor('TOK_INK', this.appThemeScheme),
        });
      }
      .controlSize(ControlSize.SMALL)
      .width(32).height(32).padding(0)
      .responseRegion(readerUnionTouchRegion(32, 32))
      .attributeModifier(new ReaderPressFeedback(Color.Transparent, this.appThemeScheme, 'native', 'native',
        this.isCurrent($$.scopeId), this.press?.key === 'close', false))
      .scale(readerPressScale(this.press?.key === 'close', this.reduceMotion))
      .opacity(readerPressOpacity(this.press?.key === 'close', this.reduceMotion))
      .animation(readerPressAnimation(this.reduceMotion))
      .onTouch((event: TouchEvent): void => {
        this.press = readerPressTarget(event, this.press, 'close', this.isCurrent($$.scopeId));
      })
      .id(`reader-source-close:${$$.scopeId}:${$$.attachment}:0`)
      .accessibilityText('关闭更换书源')
      .enabled(this.canDismissPicker())
      .hitTestBehavior(this.isCurrent($$.scopeId) ? HitTestMode.Default : HitTestMode.None)
      .customProperty('readerLayoutInvariant', typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD
        ? { role: 'key-control', id: 'source-switch-close', modalControl: true, hitTargetVp: 44,
          busy: this.state.kind === 'switching', unavailable: !this.isCurrent($$.scopeId) } as LayoutInvariantTag : undefined)
      .onClick((): void => { if (this.isCurrent($$.scopeId) && this.canDismissPicker()) this.onClose($$.scopeId); });
    }.width('100%').alignItems(VerticalAlign.Center);
  }

  @Builder
  private drawerFilter($$: SourceSwitchScopeRef) {
    Row({ space: 6 }) {
      ReaderSymbolIcon({
        symbol: readerUiSymbol('search'), iconSize: 13,
        iconColor: readerAppColor('TOK_MUTED', this.appThemeScheme), iconOpacity: 0.6,
      });
      TextInput({ text: this.query, placeholder: '筛选书源名或最新章节…' })
        .layoutWeight(1).height(this.filterHeight()).padding(0)
        .onFocus((): void => {
          if (!this.isCurrent($$.scopeId) || this.attachment !== $$.attachment) return;
          ++this.anchorRevision;
          try { this.listScroller.scrollToIndex(1, false, ScrollAlign.START); }
          catch (_) { /* Focus may outlive the closing list. */ }
        })
        .backgroundColor(Color.Transparent)
        .fontSize(12).fontColor(readerAppColor('TOK_INK', this.appThemeScheme))
        .placeholderColor(readerAppColor('TOK_MUTED', this.appThemeScheme))
        .onChange((value: string): void => {
          if (this.isCurrent($$.scopeId)) {
            ++this.anchorRevision;
            this.resetOrderFreeze();
            this.query = value;
            this.refreshRows();
          }
        });
      if (this.query.length > 0) {
        Button({ type: ButtonType.Circle, stateEffect: false }) {
          ReaderSymbolIcon({
            symbol: readerUiSymbol('close'), iconSize: 12,
            iconColor: readerAppColor('TOK_MUTED', this.appThemeScheme), iconOpacity: 0.6,
          });
        }.controlSize(ControlSize.SMALL).width(24).height(24).padding(0)
          .margin({ left: 4 })
          .responseRegion(readerUnionTouchRegion(24, 24))
          .accessibilityText('清除换源筛选')
          .attributeModifier(new ReaderPressFeedback(Color.Transparent, this.appThemeScheme, 'native', 'native',
            this.isCurrent($$.scopeId), this.press?.key === 'clear', false))
          .scale(readerPressScale(this.press?.key === 'clear', this.reduceMotion))
          .opacity(readerPressOpacity(this.press?.key === 'clear', this.reduceMotion))
          .animation(readerPressAnimation(this.reduceMotion))
          .hitTestBehavior(this.isCurrent($$.scopeId) ? HitTestMode.Default : HitTestMode.None)
          .onTouch((event: TouchEvent): void => {
            this.press = readerPressTarget(event, this.press, 'clear', this.isCurrent($$.scopeId));
          })
          .onClick((): void => {
            if (this.isCurrent($$.scopeId)) {
              ++this.anchorRevision;
              this.resetOrderFreeze();
              this.query = '';
              this.refreshRows();
            }
          });
      }
    }
    .width('100%').height(this.filterHeight() + 2 * TOK_BORDER_W).padding({ left: 10, right: 2 })
    .backgroundColor(readerAppColor('TOK_SURFACE_FIELD', this.appThemeScheme))
    .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.appThemeScheme) })
    .borderRadius(this.filterHeight() / 2 + TOK_BORDER_W)
    .alignItems(VerticalAlign.Center);
  }

  @Builder
  private drawerHero($$: SourceSwitchScopeRef) {
    Row({ space: this.narrowDrawer() ? SOURCE_SWITCH_VISUAL.narrowBookGap : SOURCE_SWITCH_VISUAL.bookGap }) {
      Stack() {
        if (this.displayCoverUrl() !== undefined) {
          Image(this.displayCoverUrl() ?? '')
            .width(SOURCE_SWITCH_VISUAL.compactCoverWidth).height(SOURCE_SWITCH_VISUAL.compactCoverHeight)
            .objectFit(ImageFit.Cover).borderRadius(SOURCE_SWITCH_VISUAL.coverRadius)
            .autoResize(true)
            .sourceSize({
              width: Math.max(1, Math.round(SOURCE_SWITCH_VISUAL.compactCoverWidth)),
              height: Math.max(1, Math.round(SOURCE_SWITCH_VISUAL.compactCoverHeight)),
            })
            .onError(this.coverFailure($$.attachment, $$.scopeId));
        } else {
          NoCoverCover({
            coverWidth: SOURCE_SWITCH_VISUAL.compactCoverWidth, coverHeight: SOURCE_SWITCH_VISUAL.compactCoverHeight,
            glyph: this.bookTitle, author: this.author,
            kindLabel: this.contentKind === 'manga' ? '漫画' : '小说',
            cornerRadius: SOURCE_SWITCH_VISUAL.coverRadius,
          });
        }
      }
      .width(SOURCE_SWITCH_VISUAL.compactCoverWidth).height(SOURCE_SWITCH_VISUAL.compactCoverHeight)
      .backgroundColor(readerAppColor(this.displayCoverUrl() !== undefined ? 'app.cover.placeholder' :
        (this.contentKind === 'manga' ? 'app.cover.comicSurfaceStart' : 'app.cover.novelSurfaceStart'), this.appThemeScheme))
      .borderRadius(SOURCE_SWITCH_VISUAL.coverRadius).clip(true);

      Column({ space: 2 }) {
        Text(this.bookTitle || '更换书源')
          .fontFamily(TYPE_SOURCE_SWITCH_NOVEL_BOOK_TITLE.fontFamily)
          .fontWeight(TYPE_SOURCE_SWITCH_NOVEL_BOOK_TITLE.fontWeight)
          .fontSize(TYPE_SOURCE_SWITCH_NOVEL_BOOK_TITLE.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_SOURCE_SWITCH_NOVEL_BOOK_TITLE.lineHeightFp, TYPE_SOURCE_SWITCH_NOVEL_BOOK_TITLE.fontSizeFp))
          .fontColor(readerAppColor('TOK_INK', this.appThemeScheme))
          .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis });
        Text(this.author.length > 0 ? this.author : '未知作者')
          .fontFamily(TYPE_SOURCE_SWITCH_NOVEL_METADATA.fontFamily)
          .fontSize(TYPE_SOURCE_SWITCH_NOVEL_METADATA.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_SOURCE_SWITCH_NOVEL_METADATA.lineHeightFp, TYPE_SOURCE_SWITCH_NOVEL_METADATA.fontSizeFp))
          .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme))
          .maxLines(this.fontScale >= 1.6 ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis });
        Text(`当前章节：${this.currentChapterTitle || this.latestChapterTitle || '暂无章节'}`)
          .fontFamily(TYPE_SOURCE_SWITCH_NOVEL_CAPTION.fontFamily)
          .fontSize(TYPE_SOURCE_SWITCH_NOVEL_CAPTION.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_SOURCE_SWITCH_NOVEL_CAPTION.lineHeightFp, TYPE_SOURCE_SWITCH_NOVEL_CAPTION.fontSizeFp))
          .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme))
          .maxLines(this.fontScale >= 1.6 ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis });
      }.layoutWeight(1).alignItems(HorizontalAlign.Start);
    }.width('100%').padding({ top: 2, bottom: SOURCE_SWITCH_VISUAL.bookPaddingY }).alignItems(VerticalAlign.Center);
  }

  @Builder
  private sweepHairline() {
    Row() {
      if (this.isSweeping() && (this.state.kind === 'candidates' || this.state.kind === 'discovering') && this.state.sweep !== undefined) {
        Progress({ value: this.state.sweep.checked, total: Math.max(1, this.state.sweep.total), type: ProgressType.Linear })
          .width('100%').height(2)
          .color(readerAppColor('TOK_PRIMARY_DARK', this.appThemeScheme))
          .backgroundColor(readerAppColor('TOK_ROW_DIVIDER', this.appThemeScheme))
          .style({ strokeWidth: 2, strokeRadius: 1, enableSmoothEffect: false });
      } else {
        Row().width('100%').height(TOK_BORDER_W).backgroundColor(readerAppColor('TOK_ROW_DIVIDER', this.appThemeScheme));
      }
    }.width('100%').height(2).alignItems(VerticalAlign.Center);
  }

  @Builder
  private drawerToolbar($$: SourceSwitchScopeRef) {
    Row({ space: 8 }) {
      Row({ space: 6 }) {
        if (this.isSweeping()) {
          LoadingProgress().width(14).height(14).color(readerAppColor('TOK_PRIMARY_DARK', this.appThemeScheme))
            .accessibilityLevel('no');
        }
        Text(this.isSweeping() && (this.state.kind === 'candidates' || this.state.kind === 'discovering') && this.state.sweep !== undefined ?
          `${this.state.sweep.checked}/${this.state.sweep.total} · 已找到 ${this.discoveryCandidateCount()} 个书源` :
          `已找到 ${this.discoveryCandidateCount()} 个可用书源`)
          .fontFamily(TYPE_SOURCE_SWITCH_NOVEL_METADATA.fontFamily)
          .fontSize(12).lineHeight('16fp').fontFeature('"tnum" 1')
          .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme))
          .layoutWeight(1).maxLines(this.fontScale >= 1.6 ? 3 : 1)
          .textOverflow({ overflow: TextOverflow.Ellipsis });
      }.layoutWeight(1).alignItems(VerticalAlign.Center);

      Row({ space: 2 }) {
        this.sortPill({ scope: $$, label: '延迟', latest: false });
        this.sortPill({ scope: $$, label: '最新', latest: true });
      }
      .padding(2).height(this.sortHeight() + 4 + 2 * TOK_BORDER_W)
      .borderRadius(this.sortHeight() / 2 + 2 + TOK_BORDER_W)
      .backgroundColor(readerAppColor('TOK_CARD_BG', this.appThemeScheme))
      .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.appThemeScheme) });
    }.width('100%').constraintSize({ minHeight: sourceSwitchNovelToolbarHeight(this.fontScale) })
      .alignItems(VerticalAlign.Center);
  }

  @Builder
  private currentSourceHighlight($$: SourceSwitchCandidateRef) {
    Row({ space: 10 }) {
      Row().width(3).height(34).borderRadius(2)
        .backgroundColor(readerAppColor('TOK_PRIMARY_DARK', this.appThemeScheme))
        .accessibilityLevel('no');
      Column({ space: 2 }) {
        Row({ space: 6 }) {
          Text($$.source.sourceName || $$.source.sourceId)
            .fontFamily(TYPE_SOURCE_SWITCH_NOVEL_NAME.fontFamily)
            .fontWeight(FontWeight.Medium)
            .fontSize(TYPE_SOURCE_SWITCH_NOVEL_NAME.fontSizeFp)
            .lineHeight(readerLineHeightFp(TYPE_SOURCE_SWITCH_NOVEL_NAME.lineHeightFp, TYPE_SOURCE_SWITCH_NOVEL_NAME.fontSizeFp))
            .fontColor(readerAppColor('TOK_PRIMARY_DARK', this.appThemeScheme))
            .layoutWeight(1).maxLines(this.fontScale >= 1.6 ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis });
          Text('当前')
            .fontFamily(TYPE_SOURCE_SWITCH_NOVEL_METADATA.fontFamily)
            .fontWeight(FontWeight.Medium)
            .fontSize(10).lineHeight('14fp')
            .padding({ left: 6, right: 6, top: 1, bottom: 1 })
            .fontColor(readerAppColor('TOK_ON_PRIMARY', this.appThemeScheme))
            .backgroundColor(readerAppColor('TOK_PRIMARY_DARK', this.appThemeScheme))
            .borderRadius(5);
        }.width('100%').alignItems(VerticalAlign.Center);
        Text(sourceSwitchNovelChapter($$.source))
          .fontFamily(TYPE_SOURCE_SWITCH_NOVEL_CHAPTER.fontFamily)
          .fontSize(TYPE_SOURCE_SWITCH_NOVEL_CHAPTER.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_SOURCE_SWITCH_NOVEL_CHAPTER.lineHeightFp, TYPE_SOURCE_SWITCH_NOVEL_CHAPTER.fontSizeFp))
          .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme))
          .maxLines(this.fontScale >= 1.6 ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis });
      }.layoutWeight(1).alignItems(HorizontalAlign.Start);
      Row({ space: 4 }) {
        ReaderSymbolIcon({
          symbol: readerUiSymbol('check'),
          iconSize: 12,
          iconColor: readerAppColor('TOK_GREEN', this.appThemeScheme),
        });
        Text('使用中')
          .fontFamily(TYPE_SOURCE_SWITCH_NOVEL_METADATA.fontFamily)
          .fontWeight(FontWeight.Medium)
          .fontSize(12).lineHeight('16fp')
          .fontColor(readerAppColor('TOK_GREEN', this.appThemeScheme));
      }.alignItems(VerticalAlign.Center);
    }
    .width('100%').padding({ left: 8, right: 10, top: 8, bottom: 8 })
    .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_PRIMARY_BORDER', this.appThemeScheme) })
    .borderRadius(10)
    .backgroundColor(readerAppColor('TOK_PRIMARY_SOFT', this.appThemeScheme))
    .accessibilityGroup(true).accessibilityText(`${$$.source.sourceName || $$.source.sourceId}，当前使用中`).accessibilitySelected(true)
    .enabled(false);
  }

  @Builder
  private drawer($$: SourceSwitchScopeRef) {
    Column({ space: 6 }) {
      if (!this.sideDrawer()) {
        Row()
          .width(SOURCE_SWITCH_VISUAL.gripWidth).height(SOURCE_SWITCH_VISUAL.gripHeight)
          .borderRadius(SOURCE_SWITCH_VISUAL.gripRadius)
          .backgroundColor(readerAppColor('TOK_LINE_STRONG', this.appThemeScheme))
          .margin({ top: 4, bottom: 2 })
          .accessibilityLevel('no');
      }
      this.drawerHeading($$);
      List({ space: 0, scroller: this.listScroller }) {
        ListItem() { this.drawerHero($$); }
          .onAreaChange(this.drawerAreaHandler($$, true));
        if (this.state.kind !== 'switching') {
          ListItem() {
            Column({ space: 6 }) {
              this.drawerFilter($$);
              this.sweepHairline();
              this.drawerToolbar($$);
              if (this.state.kind === 'candidates' && this.state.refreshError !== undefined) {
                ReaderPageState({ variant: 'inline', message: this.state.refreshError, padded: false });
              }
              if (this.state.kind === 'candidates' && this.skippedSummary().length > 0) {
                ReaderPageState({ variant: 'inline', message: this.skippedSummary(), padded: false });
              }
              if (this.currentCandidate() !== undefined) {
                this.currentSourceHighlight({ source: this.currentCandidate()! });
              }
            }.width('100%').padding({ top: 6, bottom: 6 });
          }.onAreaChange(this.drawerAreaHandler($$, true));
        }
        if (this.state.kind === 'candidates') {
          LazyForEach(this.rows, (item: SourceSwitchRow): void => {
            ListItem() {
              Row({ space: SOURCE_SWITCH_VISUAL.rowGap }) {
                Column({ space: 1 }) {
                  Text(item.source.sourceName || item.source.sourceId)
                    .fontFamily(TYPE_SOURCE_SWITCH_NOVEL_NAME.fontFamily)
                    .fontWeight(TYPE_SOURCE_SWITCH_NOVEL_NAME.fontWeight)
                    .fontSize(TYPE_SOURCE_SWITCH_NOVEL_NAME.fontSizeFp)
                    .lineHeight(readerLineHeightFp(TYPE_SOURCE_SWITCH_NOVEL_NAME.lineHeightFp, TYPE_SOURCE_SWITCH_NOVEL_NAME.fontSizeFp))
                    .fontColor(readerAppColor('TOK_INK', this.appThemeScheme))
                    .maxLines(this.fontScale >= 1.6 ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis });
                  Text(sourceSwitchNovelChapter(item.source))
                    .fontFamily(TYPE_SOURCE_SWITCH_NOVEL_CHAPTER.fontFamily)
                    .fontSize(TYPE_SOURCE_SWITCH_NOVEL_CHAPTER.fontSizeFp)
                    .lineHeight(readerLineHeightFp(TYPE_SOURCE_SWITCH_NOVEL_CHAPTER.lineHeightFp, TYPE_SOURCE_SWITCH_NOVEL_CHAPTER.fontSizeFp))
                    .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme))
                    .maxLines(this.fontScale >= 1.6 ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis });
                }.alignItems(HorizontalAlign.Start).layoutWeight(1);

                Text(this.latencyText(item.source))
                  .width(this.fontScale >= 1.6 ? '34%' : this.narrowDrawer() ?
                    SOURCE_SWITCH_VISUAL.narrowTimingColumnWidth : SOURCE_SWITCH_VISUAL.timingColumnWidth)
                  .textAlign(TextAlign.End)
                  .fontFamily(TYPE_SOURCE_SWITCH_NOVEL_LATENCY.fontFamily)
                  .fontSize(TYPE_SOURCE_SWITCH_NOVEL_LATENCY.fontSizeFp)
                  .lineHeight(readerLineHeightFp(TYPE_SOURCE_SWITCH_NOVEL_LATENCY.lineHeightFp, TYPE_SOURCE_SWITCH_NOVEL_LATENCY.fontSizeFp))
                  .fontFeature('"tnum" 1')
                  .fontColor(readerAppColor(this.latencySlow(item.source) ? 'TOK_ACCENT' : 'TOK_MUTED', this.appThemeScheme))
                  .maxLines(this.fontScale >= 1.6 ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis });
              }
              .width('100%').padding({ left: 10, right: 10, top: 6, bottom: 6 })
              .constraintSize({ minHeight: sourceSwitchNovelRowHeight(this.fontScale) })
              .alignItems(VerticalAlign.Center)
              .border({ width: { bottom: TOK_BORDER_W }, color: readerAppColor('TOK_ROW_DIVIDER', this.appThemeScheme) })
              .accessibilityGroup(true).accessibilityText(item.source.sourceName || item.source.sourceId).accessibilitySelected(false)
              .hitTestBehavior(this.isCurrent($$.scopeId) ? HitTestMode.Default : HitTestMode.None)
              .attributeModifier(new ReaderPressFeedback(Color.Transparent, this.appThemeScheme, 0, 0,
                this.isCurrent($$.scopeId), this.pressed === sourceSwitchCandidateKey(item.source.sourceId, item.source.bookUrl), false))
              .scale(readerPressScale(this.pressed === sourceSwitchCandidateKey(item.source.sourceId, item.source.bookUrl), this.reduceMotion))
              .opacity(readerPressOpacity(this.pressed === sourceSwitchCandidateKey(item.source.sourceId, item.source.bookUrl), this.reduceMotion))
              .onTouch((event: TouchEvent): void => {
                if ($$.attachment === this.attachment) {
                  if (event.type === TouchType.Down) this.beginTouchFreeze();
                  else if (event.type === TouchType.Up || event.type === TouchType.Cancel) this.endTouchFreeze();
                }
                this.rowPress.observe(event, sourceSwitchCandidateKey(item.source.sourceId, item.source.bookUrl), this.isCurrent($$.scopeId));
              })
              .onClick((): void => {
                if (this.isCurrent($$.scopeId)) this.onSelectCandidate(item.source, $$.scopeId);
              });
            }.transition(TransitionEffect.OPACITY);
          }, (item: SourceSwitchRow): string => this.rows.renderKey(item));
        } else {
          ListItem() {
            if (this.state.kind === 'switching') {
              ReaderPageState({ padded: false, title: '正在更换书源', loading: true, message: this.progressSourceName() })
                .id(`reader-source-detail-switching:${$$.scopeId}`)
                .padding({ top: 24, bottom: 24 })
                .onAppear((): void => {
                  if (typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD) readerLayoutInvariantChanged();
                });
            } else if (this.state.kind === 'discovering') {
              ReaderPageState({ padded: false, title: '正在查找书源', loading: true,
                message: this.state.sweep === undefined ? '' : `已检查 ${this.state.sweep.checked} / ${this.state.sweep.total}` }).padding({ top: 24, bottom: 24 });
            } else if (this.state.kind === 'failure' || this.state.kind === 'discoveryError') {
              ReaderPageState({ padded: false, title: this.state.kind === 'failure' ? '请核对换源结果' : '查找书源失败', message: this.state.message,
                actionLabel: this.currentActions().errorLabel,
                actionEnabled: this.currentActions().errorEnabled,
                secondaryActionLabel: this.state.kind === 'failure' && this.state.transactionId !== undefined ? '换回原书源' : '',
                onAction: (): void => {
                  if (!this.isCurrent($$.scopeId)) return;
                  dispatchSourceSwitchAction(this.currentActions().error, $$.scopeId, this.actionCallbacks());
                },
                onSecondaryAction: (): void => { if (this.isCurrent($$.scopeId)) this.onRollback($$.scopeId); } }).padding({ top: 24, bottom: 24 });
            } else if (this.state.kind === 'empty' && this.skippedSummary().length > 0) {
              ReaderPageState({ padded: false, title: discoverySkippedEmptyTitle(this.skippedSources()),
                message: this.skippedSummary(), actionLabel: this.currentActions().errorLabel,
                actionEnabled: this.currentActions().errorEnabled,
                onAction: (): void => {
                  if (!this.isCurrent($$.scopeId)) return;
                  dispatchSourceSwitchAction(this.currentActions().error, $$.scopeId, this.actionCallbacks());
                } }).padding({ top: 24, bottom: 24 });
            } else {
              ReaderPageState({ padded: false, title: this.state.kind === 'success' ? '换源已确认' : '暂无可用书源',
                actionLabel: this.currentActions().errorLabel,
                actionEnabled: this.currentActions().errorEnabled,
                onAction: (): void => {
                  if (!this.isCurrent($$.scopeId)) return;
                  dispatchSourceSwitchAction(this.currentActions().error, $$.scopeId, this.actionCallbacks());
                } }).padding({ top: 24, bottom: 24 });
            }
          }
        }
      }.width('100%').layoutWeight(1).scrollBar(BarState.Off)
        .maintainVisibleContentPosition(true)
        .onScrollIndex((first: number): void => { if ($$.attachment === this.attachment) this.firstVisible = first; })
        .onTouch((event: TouchEvent): void => {
          if ($$.attachment !== this.attachment) return;
          if (event.type === TouchType.Down) {
            ++this.anchorRevision;
            this.beginTouchFreeze();
          } else if (event.type === TouchType.Up || event.type === TouchType.Cancel) {
            this.endTouchFreeze();
          }
        })
        .onScrollStart((): void => {
          if ($$.attachment !== this.attachment) return;
          ++this.anchorRevision;
          this.beginScrollFreeze();
          this.rowPress.cancel();
        })
        .onScrollStop((): void => { if ($$.attachment === this.attachment) this.endScrollFreeze(); });
    }.width('100%').height('100%').alignItems(HorizontalAlign.Center)
      .id(`reader-source-drawer:${$$.scopeId}:${$$.attachment}:0`)
      .padding({
        left: this.sideDrawer() ? 16 : Math.max(16, readerInteractiveSafeLeft(ReaderWindowCoordinator.metrics())),
        top: this.sideDrawer() ? Math.max(12, this.consumeTopInset ? readerStableInteractiveSafeTop(ReaderWindowCoordinator.metrics()) : 0) : 4,
        right: Math.max(16, readerInteractiveSafeRight(ReaderWindowCoordinator.metrics())), bottom: this.drawerBottom(),
      })
      .onAreaChange(this.drawerAreaHandler($$, false));
  }
}
