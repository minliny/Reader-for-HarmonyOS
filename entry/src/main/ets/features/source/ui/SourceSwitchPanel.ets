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
import type { SourceSwitchPanelState } from '../../../common/SourceSwitchPresentationState';
import { bookSearchDuration as sourceSwitchSearchLatency } from '../../../app/library/BookSearchTiming';
import { readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { ReaderSymbolIcon } from '../../../ui/foundation/ReaderSymbolIcon';
import { readerUnionTouchRegion } from '../../../ui/controls/ReaderActionAccessibility';
import { ReaderBoundedSurface } from '../../../ui/surfaces/ReaderBoundedSurface';
import { ReaderArrayDataSource } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { readerInteractiveSafeBottom, readerStableInteractiveSafeTop } from '../../../ui/foundation/ReaderWindowMetrics';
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
import { NoCoverCover } from '../../../ui/patterns/NoCoverCover';
import { SOURCE_SWITCH_VISUAL } from '../../../ui/patterns/SourceSwitchVisual';
import { ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import { sourceSwitchCandidateKey } from '../../../common/SourceSwitchContracts';
import { SourceSwitchProgress } from './SourceSwitchProgress';
import { sourceSwitchCandidateMatches, sourceSwitchNovelChapter, sourceSwitchNovelDrawerHeight, sourceSwitchNovelLatency,
  sourceSwitchNovelRowHeight, sourceSwitchOrderByChapter, sourceSwitchOrderByLatency } from './SourceSwitchNovelPresentation';
import { FrameCallback } from '@kit.ArkUI';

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

/** Shared modal carrier for the detail and retained reader source picker. */
@Component
export struct SourceSwitchPanel {
  @StorageProp('readerAppScheme') private appThemeScheme: string = 'day';
  @StorageProp('readerWindowMetricsRevision') private metricsRevision: number = 0;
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
  @Prop @Watch('refreshRows') state: SourceSwitchPanelState;
  @State private query: string = '';
  @State private latestFirst: boolean = false;
  private readonly rows = new ReaderArrayDataSource<SourceSwitchCandidate>();
  @Prop currentSourceId: string = '';
  @Prop bookTitle: string = '';
  @Prop author: string = '';
  @Prop @Watch('resetCover') coverUrl: string = '';
  @State private coverFailed: boolean = false;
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
        .onClick((): void => { if (this.isCurrent($$.scopeId)) this.onClose($$.scopeId); });
      }
      if (this.showing && this.state.kind === 'switching') {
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
        ? { role: 'modal-overlay', id: 'source-switch', active: this.showing, expectsModalControl: this.state.kind !== 'switching',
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

  private resetCover(): void { this.coverFailed = false; }

  private coverFailure(attachment: number, scopeId: number): () => void {
    const url = this.coverUrl;
    return (): void => {
      if (this.isCurrent(scopeId) && this.attachment === attachment && this.coverUrl === url) this.coverFailed = true;
    };
  }

  private isSweeping(): boolean {
    return this.state.kind === 'discovering' || (this.state.kind === 'candidates' && this.state.refreshing === true);
  }

  private candidateRows(): SourceSwitchCandidate[] {
    if (this.state.kind !== 'candidates') return [];
    const matching = this.state.candidates.filter((row: SourceSwitchCandidate): boolean => sourceSwitchCandidateMatches(row, this.query));
    return this.latestFirst ? sourceSwitchOrderByChapter(matching, this.state.allowCachedLatency) :
      sourceSwitchOrderByLatency(matching, this.state.allowCachedLatency);
  }

  private refreshRows(): void {
    const visible = this.candidateRows().filter((row: SourceSwitchCandidate): boolean => row.isCurrent !== true);
    if (!this.mounted || this.attachment === 0 || !this.showing || this.state.kind !== 'candidates') {
      if (!this.showing || this.state.kind === 'switching') this.resetPress();
      else this.rowPress.cancel();
      this.rows.replaceRows(visible);
      return;
    }
    // Keep the List and its scroller mounted while the projected candidates change.
    this.getUIContext().animateTo(readerMotionAnimateParam('source.switch.list.update', this.reduceMotion),
      (): void => this.rows.replaceRows(visible));
  }

  private discoveryCandidateCount(): number {
    if (this.state.kind !== 'candidates') return 0;
    return this.candidateRows().filter((row: SourceSwitchCandidate): boolean => row.isCurrent !== true).length;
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
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Text($$.label)
        .fontFamily(TYPE_SOURCE_SWITCH_NOVEL_METADATA.fontFamily)
        .fontWeight(this.latestFirst === $$.latest ? FontWeight.Medium : FontWeight.Regular)
        .fontSize(12).lineHeight('16fp')
        .fontColor(readerAppColor(this.latestFirst === $$.latest ? 'TOK_GREEN' : 'TOK_MUTED', this.appThemeScheme))
        .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
    }
    .height(22).constraintSize({ minWidth: 44 }).padding({ left: 9, right: 9 })
    .responseRegion(readerUnionTouchRegion('100%', 22))
    .attributeModifier(new ReaderPressFeedback(readerAppColor(this.latestFirst === $$.latest ?
      'TOK_PRIMARY_SOFT' : 'app.surface.transparent', this.appThemeScheme), this.appThemeScheme, 11, 11,
      this.isCurrent($$.scope.scopeId), this.press?.key === $$.label, false))
    .scale(readerPressScale(this.press?.key === $$.label, this.reduceMotion))
    .opacity(readerPressOpacity(this.press?.key === $$.label, this.reduceMotion))
    .animation(readerPressAnimation(this.reduceMotion))
    .accessibilitySelected(this.latestFirst === $$.latest)
    .enabled(this.isCurrent($$.scope.scopeId))
    .onTouch((event: TouchEvent): void => {
      this.press = readerPressTarget(event, this.press, $$.label, this.isCurrent($$.scope.scopeId));
    })
    .onClick((): void => {
      if (this.isCurrent($$.scope.scopeId)) { this.latestFirst = $$.latest; this.refreshRows(); }
    });
  }

  @Builder
  private drawerHero($$: SourceSwitchScopeRef) {
    Row({ space: this.narrowDrawer() ? SOURCE_SWITCH_VISUAL.narrowBookGap : SOURCE_SWITCH_VISUAL.bookGap }) {
      Stack() {
        if (!this.coverFailed && bookCoverDisplayUrl(this.coverUrl) !== undefined) {
          Image(bookCoverDisplayUrl(this.coverUrl) ?? '')
            .width(SOURCE_SWITCH_VISUAL.coverWidth).height(SOURCE_SWITCH_VISUAL.coverHeight)
            .objectFit(ImageFit.Cover).borderRadius(SOURCE_SWITCH_VISUAL.coverRadius)
            .onError(this.coverFailure($$.attachment, $$.scopeId));
        } else {
          NoCoverCover({
            coverWidth: SOURCE_SWITCH_VISUAL.coverWidth, coverHeight: SOURCE_SWITCH_VISUAL.coverHeight,
            glyph: this.bookTitle, author: this.author,
            kindLabel: this.contentKind === 'manga' ? '漫画' : '小说',
            cornerRadius: SOURCE_SWITCH_VISUAL.coverRadius,
          });
        }
      }.width(SOURCE_SWITCH_VISUAL.coverWidth).height(SOURCE_SWITCH_VISUAL.coverHeight).borderRadius(SOURCE_SWITCH_VISUAL.coverRadius).clip(true);

      Column({ space: 6 }) {
        Column({ space: 2 }) {
          Row({ space: 6 }) {
            Text(this.bookTitle || '更换书源')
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
                  symbol: readerUiSymbol(this.isSweeping() ? 'close' : 'refresh'), iconSize: 12,
                  iconColor: readerAppColor('TOK_GREEN', this.appThemeScheme),
                });
                Text(this.isSweeping() ? '停止' : '重查')
                  .fontFamily(TYPE_SOURCE_SWITCH_NOVEL_ACTION.fontFamily)
                  .fontWeight(TYPE_SOURCE_SWITCH_NOVEL_ACTION.fontWeight)
                  .fontSize(TYPE_SOURCE_SWITCH_NOVEL_ACTION.fontSizeFp)
                  .lineHeight(readerLineHeightFp(TYPE_SOURCE_SWITCH_NOVEL_ACTION.lineHeightFp, TYPE_SOURCE_SWITCH_NOVEL_ACTION.fontSizeFp))
                  .fontColor(readerAppColor('TOK_GREEN', this.appThemeScheme))
                  .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
              }.alignItems(VerticalAlign.Center);
            }
            .height(32).padding({ left: 10, right: 10 })
            .responseRegion(readerUnionTouchRegion('100%', 32))
            .attributeModifier(new ReaderPressFeedback(readerAppColor('TOK_PRIMARY_SOFT', this.appThemeScheme),
              this.appThemeScheme, 16, 16, this.isCurrent($$.scopeId), this.press?.key === 'sweep', false))
            .scale(readerPressScale(this.press?.key === 'sweep', this.reduceMotion))
            .opacity(readerPressOpacity(this.press?.key === 'sweep', this.reduceMotion))
            .animation(readerPressAnimation(this.reduceMotion))
            .onTouch((event: TouchEvent): void => {
              this.press = readerPressTarget(event, this.press, 'sweep', this.isCurrent($$.scopeId));
            })
            .enabled(this.isCurrent($$.scopeId))
            .onClick((): void => {
              if (!this.isCurrent($$.scopeId)) return;
              if (this.isSweeping()) this.onStop($$.scopeId); else this.onRefresh($$.scopeId);
            });

            Button({ type: ButtonType.Circle, stateEffect: false }) {
              ReaderSymbolIcon({
                symbol: readerUiSymbol('close'), iconSize: 18,
                iconColor: readerAppColor('TOK_INK', this.appThemeScheme),
              });
            }
            .width(44).height(44).padding(0).borderRadius(22)
            .attributeModifier(new ReaderPressFeedback(Color.Transparent, this.appThemeScheme, 22, 22,
              this.isCurrent($$.scopeId), this.press?.key === 'close', false))
            .scale(readerPressScale(this.press?.key === 'close', this.reduceMotion))
            .opacity(readerPressOpacity(this.press?.key === 'close', this.reduceMotion))
            .animation(readerPressAnimation(this.reduceMotion))
            .onTouch((event: TouchEvent): void => {
              this.press = readerPressTarget(event, this.press, 'close', this.isCurrent($$.scopeId));
            })
            .id(`reader-source-close:${$$.scopeId}:${$$.attachment}:0`)
            .accessibilityText('关闭更换书源')
            .enabled(this.isCurrent($$.scopeId))
            .customProperty('readerLayoutInvariant', typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD
              ? { role: 'key-control', id: 'source-switch-close', modalControl: true, busy: this.state.kind === 'switching',
                unavailable: !this.isCurrent($$.scopeId) } as LayoutInvariantTag : undefined)
            .onClick((): void => { if (this.isCurrent($$.scopeId)) this.onClose($$.scopeId); });
          }.width('100%').alignItems(VerticalAlign.Center);

          Text(this.author.length > 0 ? this.author : '未知作者')
            .fontFamily(TYPE_SOURCE_SWITCH_NOVEL_METADATA.fontFamily)
            .fontSize(TYPE_SOURCE_SWITCH_NOVEL_METADATA.fontSizeFp)
            .lineHeight(readerLineHeightFp(TYPE_SOURCE_SWITCH_NOVEL_METADATA.lineHeightFp, TYPE_SOURCE_SWITCH_NOVEL_METADATA.fontSizeFp))
            .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme))
            .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
          Text(`当前章节：${this.currentChapterTitle || this.latestChapterTitle || '暂无章节'}`)
            .fontFamily(TYPE_SOURCE_SWITCH_NOVEL_CAPTION.fontFamily)
            .fontSize(TYPE_SOURCE_SWITCH_NOVEL_CAPTION.fontSizeFp)
            .lineHeight(readerLineHeightFp(TYPE_SOURCE_SWITCH_NOVEL_CAPTION.lineHeightFp, TYPE_SOURCE_SWITCH_NOVEL_CAPTION.fontSizeFp))
            .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme))
            .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
        }.width('100%').alignItems(HorizontalAlign.Start);

        Row({ space: 6 }) {
          ReaderSymbolIcon({
            symbol: readerUiSymbol('search'), iconSize: 13,
            iconColor: readerAppColor('TOK_MUTED', this.appThemeScheme), iconOpacity: 0.6,
          });
          TextInput({ text: this.query, placeholder: '筛选书源名或最新章节…' })
            .layoutWeight(1).height(32).padding(0).margin({ right: this.query.length > 0 ? 4 : 0 })
            .backgroundColor(Color.Transparent)
            .fontSize(12).fontColor(readerAppColor('TOK_INK', this.appThemeScheme))
            .placeholderColor(readerAppColor('TOK_MUTED', this.appThemeScheme))
            .onChange((value: string): void => {
              if (this.isCurrent($$.scopeId)) { this.query = value; this.refreshRows(); }
            });
          if (this.query.length > 0) {
            Button({ type: ButtonType.Circle, stateEffect: false }) {
              ReaderSymbolIcon({
                symbol: readerUiSymbol('close'), iconSize: 12,
                iconColor: readerAppColor('TOK_MUTED', this.appThemeScheme), iconOpacity: 0.6,
              });
            }.width(24).height(24).padding(0)
              .responseRegion(readerUnionTouchRegion(24, 24))
              .accessibilityText('清除筛选')
              .attributeModifier(new ReaderPressFeedback(Color.Transparent, this.appThemeScheme, 12, 12,
                this.isCurrent($$.scopeId), this.press?.key === 'clear', false))
              .scale(readerPressScale(this.press?.key === 'clear', this.reduceMotion))
              .opacity(readerPressOpacity(this.press?.key === 'clear', this.reduceMotion))
              .animation(readerPressAnimation(this.reduceMotion))
              .enabled(this.isCurrent($$.scopeId))
              .onTouch((event: TouchEvent): void => {
                this.press = readerPressTarget(event, this.press, 'clear', this.isCurrent($$.scopeId));
              })
              .onClick((): void => { if (this.isCurrent($$.scopeId)) { this.query = ''; this.refreshRows(); } });
          }
        }
        .width('100%').height(34).padding({ left: 10, right: 10 })
        .backgroundColor(readerAppColor('TOK_SURFACE_FIELD', this.appThemeScheme))
        .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.appThemeScheme) })
        .borderRadius(17)
        .alignItems(VerticalAlign.Center);
      }.layoutWeight(1).alignItems(HorizontalAlign.Start).justifyContent(FlexAlign.SpaceBetween)
        .constraintSize({ minHeight: SOURCE_SWITCH_VISUAL.coverHeight });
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
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
      }.layoutWeight(1).alignItems(VerticalAlign.Center);

      Row({ space: 2 }) {
        this.sortPill({ scope: $$, label: '延迟', latest: false });
        this.sortPill({ scope: $$, label: '最新', latest: true });
      }
      .padding(2).height(26).borderRadius(13)
      .backgroundColor(readerAppColor('TOK_CARD_BG', this.appThemeScheme))
      .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.appThemeScheme) });
    }.width('100%').height(44).alignItems(VerticalAlign.Center);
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
            .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
          Text('当前')
            .fontFamily(TYPE_SOURCE_SWITCH_NOVEL_METADATA.fontFamily)
            .fontWeight(FontWeight.Medium)
            .fontSize(10).lineHeight('14fp')
            .padding({ left: 6, right: 6, top: 1, bottom: 1 })
            .fontColor(readerAppColor('TOK_ON_PRIMARY', this.appThemeScheme))
            .backgroundColor(readerAppColor('TOK_PRIMARY_DARK', this.appThemeScheme))
            .borderRadius(5);
        }.alignItems(VerticalAlign.Center);
        Text(sourceSwitchNovelChapter($$.source))
          .fontFamily(TYPE_SOURCE_SWITCH_NOVEL_CHAPTER.fontFamily)
          .fontSize(TYPE_SOURCE_SWITCH_NOVEL_CHAPTER.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_SOURCE_SWITCH_NOVEL_CHAPTER.lineHeightFp, TYPE_SOURCE_SWITCH_NOVEL_CHAPTER.fontSizeFp))
          .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme))
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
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
      this.drawerHero($$);
      this.sweepHairline();
      this.drawerToolbar($$);

      if (this.state.kind === 'candidates') {
        if (this.state.refreshError !== undefined) {
          ReaderPageState({ variant: 'inline', message: this.state.refreshError, padded: false });
        }
        List({ space: 0 }) {
          if (this.currentCandidate() !== undefined) {
            ListItem() {
              Column() {
                this.currentSourceHighlight({ source: this.currentCandidate()! });
              }.width('100%').padding({ top: 4, bottom: 4 });
            }
          }
          LazyForEach(this.rows, (source: SourceSwitchCandidate): void => {
            ListItem() {
              Row({ space: SOURCE_SWITCH_VISUAL.rowGap }) {
                Column({ space: 1 }) {
                  Text(source.sourceName || source.sourceId)
                    .fontFamily(TYPE_SOURCE_SWITCH_NOVEL_NAME.fontFamily)
                    .fontWeight(TYPE_SOURCE_SWITCH_NOVEL_NAME.fontWeight)
                    .fontSize(TYPE_SOURCE_SWITCH_NOVEL_NAME.fontSizeFp)
                    .lineHeight(readerLineHeightFp(TYPE_SOURCE_SWITCH_NOVEL_NAME.lineHeightFp, TYPE_SOURCE_SWITCH_NOVEL_NAME.fontSizeFp))
                    .fontColor(readerAppColor('TOK_INK', this.appThemeScheme))
                    .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
                  Text(sourceSwitchNovelChapter(source))
                    .fontFamily(TYPE_SOURCE_SWITCH_NOVEL_CHAPTER.fontFamily)
                    .fontSize(TYPE_SOURCE_SWITCH_NOVEL_CHAPTER.fontSizeFp)
                    .lineHeight(readerLineHeightFp(TYPE_SOURCE_SWITCH_NOVEL_CHAPTER.lineHeightFp, TYPE_SOURCE_SWITCH_NOVEL_CHAPTER.fontSizeFp))
                    .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme))
                    .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
                }.alignItems(HorizontalAlign.Start).layoutWeight(1);

                Text(this.latencyText(source))
                  .width(this.narrowDrawer() ? SOURCE_SWITCH_VISUAL.narrowTimingColumnWidth : SOURCE_SWITCH_VISUAL.timingColumnWidth)
                  .textAlign(TextAlign.End)
                  .fontFamily(TYPE_SOURCE_SWITCH_NOVEL_LATENCY.fontFamily)
                  .fontSize(TYPE_SOURCE_SWITCH_NOVEL_LATENCY.fontSizeFp)
                  .lineHeight(readerLineHeightFp(TYPE_SOURCE_SWITCH_NOVEL_LATENCY.lineHeightFp, TYPE_SOURCE_SWITCH_NOVEL_LATENCY.fontSizeFp))
                  .fontFeature('"tnum" 1')
                  .fontColor(readerAppColor(this.latencySlow(source) ? 'TOK_ACCENT' : 'TOK_MUTED', this.appThemeScheme))
                  .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
              }
              .width('100%').padding({ left: 10, right: 10, top: 6, bottom: 6 })
              .constraintSize({ minHeight: sourceSwitchNovelRowHeight(1) })
              .alignItems(VerticalAlign.Center)
              .border({ width: { bottom: TOK_BORDER_W }, color: readerAppColor('TOK_ROW_DIVIDER', this.appThemeScheme) })
              .accessibilityGroup(true).accessibilityText(source.sourceName || source.sourceId).accessibilitySelected(false)
              .enabled(this.isCurrent($$.scopeId))
              .attributeModifier(new ReaderPressFeedback(Color.Transparent, this.appThemeScheme, 0, 0,
                this.isCurrent($$.scopeId), this.pressed === sourceSwitchCandidateKey(source.sourceId, source.bookUrl), false))
              .scale(readerPressScale(this.pressed === sourceSwitchCandidateKey(source.sourceId, source.bookUrl), this.reduceMotion))
              .opacity(readerPressOpacity(this.pressed === sourceSwitchCandidateKey(source.sourceId, source.bookUrl), this.reduceMotion))
              .onTouch((event: TouchEvent): void => {
                this.rowPress.observe(event, sourceSwitchCandidateKey(source.sourceId, source.bookUrl), this.isCurrent($$.scopeId));
              })
              .onClick((): void => {
                if (this.isCurrent($$.scopeId)) this.onSelectCandidate(source, $$.scopeId);
              });
            }.transition(TransitionEffect.OPACITY);
          }, (source: SourceSwitchCandidate): string => JSON.stringify([
            sourceSwitchCandidateKey(source.sourceId, source.bookUrl),
            source.sourceName ?? '',
            source.latestChapterTitle ?? '',
            source.latencyMs ?? '',
            source.latencyFromCache ?? false,
            source.sourceVersion ?? '',
            source.isCurrent ?? false,
            this.state.kind === 'candidates' && this.state.allowCachedLatency === true,
          ]));
        }.width('100%').layoutWeight(1).scrollBar(BarState.Off).onScrollStart((): void => this.rowPress.cancel());
      } else if (this.state.kind === 'discovering') {
        ReaderPageState({ title: '正在查找书源', loading: true,
          message: this.state.sweep === undefined ? '' : `已检查 ${this.state.sweep.checked} / ${this.state.sweep.total}` });
      } else if (this.state.kind === 'failure' || this.state.kind === 'discoveryError') {
        ReaderPageState({ title: this.state.kind === 'failure' ? '请核对换源结果' : '查找书源失败', message: this.state.message,
          actionLabel: this.state.kind === 'failure' && this.state.reconcile ? '核对结果' : '重试',
          secondaryActionLabel: this.state.kind === 'failure' && this.state.transactionId !== undefined ? '换回原书源' : '',
          onAction: (): void => { if (this.isCurrent($$.scopeId)) this.onRetry($$.scopeId); },
          onSecondaryAction: (): void => { if (this.isCurrent($$.scopeId)) this.onRollback($$.scopeId); } });
      } else {
        ReaderPageState({ title: this.state.kind === 'success' ? '换源已确认' : '暂无可用书源', actionLabel: '重查',
          onAction: (): void => { if (this.isCurrent($$.scopeId)) this.onRetry($$.scopeId); } });
      }
    }.width('100%').height('100%').alignItems(HorizontalAlign.Center)
      .padding({ left: 16, top: this.sideDrawer() ? 12 : 4, right: 16, bottom: readerInteractiveSafeBottom(ReaderWindowCoordinator.metrics()) + 12 });
  }
}
