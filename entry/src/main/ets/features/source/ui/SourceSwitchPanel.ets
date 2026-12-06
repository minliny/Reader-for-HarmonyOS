import { READER_LAYOUT_DEBUG_BUILD, readerLayoutInvariantChanged } from '../../../ui/foundation/ReaderLayoutInvariantSignals';
import type { LayoutInvariantTag } from '../../../ui/layout/LayoutInvariantEvaluator';
import { READER_REDUCED_FADE_MS, READER_SHEET_CLOSE_MS } from '../../../ui/foundation/ProductMotionTiming';
import type { SourceSwitchPresentation } from '../presentation/SourceSwitchPresentation';
import { motionAnimateParam } from '../../../ui/foundation/MotionSpec';
import { readerMotionReducedFadeParam } from '../../../ui/foundation/ReaderMotionPolicy';
import { resolveDrawerSpec } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import { defaultNavigationPreferences, ReaderModalScrimModifier } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import type { ReaderNavigationPreferences } from '../../../common/HarmonyCapabilityPolicy';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import type { SourceSwitchCandidate } from '../../../common/SourceSwitchContracts';
import type { SourceSwitchPanelState } from '../../../common/SourceSwitchPresentationState';
import { ReaderBoundedSurface } from '../../../ui/surfaces/ReaderBoundedSurface';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { ReaderArrayDataSource } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { readerInteractiveSafeBottom, readerStableInteractiveSafeTop } from '../../../ui/foundation/ReaderWindowMetrics';
import { ReaderDelayedRowPress } from '../../../ui/foundation/ReaderPressMotion';
import { bookCoverDisplayUrl } from '../../../app/library/BookCoverDisplay';
import { NoCoverCover } from '../../../ui/patterns/NoCoverCover';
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

/** Shared modal carrier for the detail and retained reader source picker. */
@Component
export struct SourceSwitchPanel {
  @StorageProp('readerAppScheme') private appThemeScheme: string = 'day';
  @StorageProp('readerNavigationAppearancePreferences') private appearancePreferences: ReaderNavigationPreferences =
    defaultNavigationPreferences();
  @StorageProp('readerAppForeground') private appForeground: boolean = true;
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
  private readonly rowPress = new ReaderDelayedRowPress((id: string): void => { this.pressed = id; });
  @Prop currentSourceName: string = '';
  @Prop latestChapterTitle: string = '';
  @Prop currentChapterTitle: string = '';
  @Prop contentKind: string = 'text';
  @Prop reduceMotion: boolean = false;
  @Prop consumeTopInset: boolean = true;
  @Prop allowCancelWhileSwitching: boolean = false;
  @Prop interactive: boolean = true;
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
    this.rowPress.cancel();
    this.surfaceRevision += 1;
    const surface = this.attachedSurface, attachment = this.attachment, scope = this.attachedScope;
    this.postSurfaceAction((): void => surface?.detachSurface(attachment, scope));
  }
  private surfaceChanged(): void {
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
    Stack({ alignContent: Alignment.Bottom }) {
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
          sourceName: this.progressSourceName(),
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
        }).transition(TransitionEffect.OPACITY.animation(motionAnimateParam('app.sheet.close')),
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
    const window = ReaderWindowCoordinator.metrics().windowRect;
    return window.width > 780 && window.width > window.height;
  }

  private drawerWidth(): number {
    const width = ReaderWindowCoordinator.metrics().windowRect.width;
    return this.sideDrawer() ? Math.min(520, width * .48) : width;
  }

  private drawerHeight(): number {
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

  private refreshRows(): void {
    if (this.state.kind !== 'candidates') {
      this.rows.replaceRows([]);
      return;
    }
    const matching = this.state.candidates.filter((row: SourceSwitchCandidate): boolean => sourceSwitchCandidateMatches(row, this.query));
    this.rows.replaceRows(this.latestFirst ? sourceSwitchOrderByChapter(matching, this.state.allowCachedLatency) :
      sourceSwitchOrderByLatency(matching, this.state.allowCachedLatency));
  }

  @Builder
  private drawer($$: SourceSwitchScopeRef) {
    Column({ space: 8 }) {
      Row() {
        Text('更换书源').id(`reader-source-heading:${$$.scopeId}:${$$.attachment}:0`)
          .fontSize(20).fontColor(readerAppColor('TOK_INK', this.appThemeScheme)).layoutWeight(1);
        ReaderButton({ label: '关闭', focusId: `reader-source-close:${$$.scopeId}:${$$.attachment}:0`, variant: 'tonal',
          actionEnabled: this.isCurrent($$.scopeId),
          layoutInvariantTag: typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD
            ? { role: 'key-control', id: 'source-switch-close', modalControl: true, busy: this.state.kind === 'switching', unavailable: !this.isCurrent($$.scopeId) } as LayoutInvariantTag
            : undefined,
          onAction: (): void => { if (this.isCurrent($$.scopeId)) this.onClose($$.scopeId); } });
      }.width('100%');
      Row({ space: 10 }) {
        if (!this.coverFailed && bookCoverDisplayUrl(this.coverUrl) !== undefined) {
          Image(bookCoverDisplayUrl(this.coverUrl) ?? '').width(45).height(60).objectFit(ImageFit.Cover)
            .borderRadius(6).onError(this.coverFailure($$.attachment, $$.scopeId));
        } else {
          NoCoverCover({ coverWidth: 45, coverHeight: 60, glyph: this.bookTitle, author: this.author,
            kindLabel: this.contentKind === 'manga' ? '漫画' : '小说' });
        }
        Column({ space: 4 }) {
          Text(this.author.length > 0 ? `${this.bookTitle} · ${this.author}` : this.bookTitle)
            .fontSize(14).fontColor(readerAppColor('TOK_INK', this.appThemeScheme))
            .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis }).width('100%');
          Text(this.currentChapterTitle || this.latestChapterTitle).fontSize(12)
            .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme))
            .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis }).width('100%');
        }.layoutWeight(1);
      }.width('100%');
      if (this.state.kind === 'candidates') {
        TextInput({ text: this.query, placeholder: '筛选书源或章节' }).onChange((value: string): void => {
          if (this.isCurrent($$.scopeId)) { this.query = value; this.refreshRows(); }
        });
        Row({ space: 8 }) {
          ReaderButton({ label: this.latestFirst ? '最新章优先' : '延迟优先', variant: 'tonal',
            onAction: (): void => { if (this.isCurrent($$.scopeId)) { this.latestFirst = !this.latestFirst; this.refreshRows(); } } });
          ReaderButton({ label: this.state.refreshing ? '停止' : '重查', variant: 'tonal',
            onAction: (): void => {
              if (!this.isCurrent($$.scopeId)) return;
              if (this.state.kind === 'candidates' && this.state.refreshing) this.onStop($$.scopeId); else this.onRefresh($$.scopeId);
            } });
        }.width('100%');
        if (this.state.sweep !== undefined && this.state.refreshing) {
          ReaderPageState({ variant: 'inline', loading: true, padded: false, message: `已检查 ${this.state.sweep.checked} / ${this.state.sweep.total}` });
        }
        if (this.state.refreshError !== undefined) ReaderPageState({ variant: 'inline', message: this.state.refreshError, padded: false });
        List({ space: 4 }) {
          LazyForEach(this.rows, (source: SourceSwitchCandidate): void => {
            ListItem() {
              Row() {
                Column() {
                  Text(source.sourceName || source.sourceId).fontColor(readerAppColor('TOK_INK', this.appThemeScheme))
                    .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
                  Text(`${sourceSwitchNovelChapter(source)} · ${sourceSwitchNovelLatency(source, this.state.kind === 'candidates' && this.state.allowCachedLatency === true)}`)
                    .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme)).fontSize(11)
                    .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
                }.alignItems(HorizontalAlign.Start).layoutWeight(1);
              }.width('100%').padding({ left: 12, right: 10 }).constraintSize({ minHeight: sourceSwitchNovelRowHeight(1) })
                .accessibilityGroup(true).accessibilityText(source.sourceName || source.sourceId).accessibilitySelected(source.isCurrent === true)
                .enabled(this.isCurrent($$.scopeId) && source.isCurrent !== true)
                .backgroundColor(this.pressed === sourceSwitchCandidateKey(source.sourceId, source.bookUrl)
                  ? readerAppColor('app.sourceSwitch.selectedRow', this.appThemeScheme) : Color.Transparent)
                .onTouch((event: TouchEvent): void => {
                  this.rowPress.observe(event, sourceSwitchCandidateKey(source.sourceId, source.bookUrl),
                    this.isCurrent($$.scopeId) && source.isCurrent !== true);
                })
                .onClick((): void => {
                  if (this.isCurrent($$.scopeId) && source.isCurrent !== true) this.onSelectCandidate(source, $$.scopeId);
                });
            }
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
        ReaderButton({ label: '停止', variant: 'tonal', onAction: (): void => { if (this.isCurrent($$.scopeId)) this.onStop($$.scopeId); } });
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
    }.width('100%').height('100%').padding({ left: 16, top: 12, right: 16, bottom: readerInteractiveSafeBottom(ReaderWindowCoordinator.metrics()) + 12 });
  }
}
