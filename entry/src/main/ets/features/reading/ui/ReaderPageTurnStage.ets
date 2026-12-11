import { PathShape } from '@ohos.arkui.shape';
import { readerThemeDefinition } from '../../../ui/foundation/ReaderThemeRegistry';
import { readerTransitionsEnabled } from '../../../ui/foundation/ReaderTransitionSignals';
import { readerWindowMetrics } from '../../../ui/foundation/ReaderWindowEnvironment';
import { ReaderUIFrameCallback } from './ReaderUIFrameCallback';
import type { ReaderQuoteCardAction } from '../application/ReaderShareActions';
import {
  createDefaultReaderAppearanceSnapshot,
  resolveMeasuredReaderAppearanceSnapshot,
  type ReaderAppearanceSnapshot,
} from '../application/ReaderAppearanceState';
import {
  createDefaultReaderReadingLayout,
  type ReaderReadingLayoutSnapshot,
} from './ReaderLayoutGeometry';
import {
  createDefaultReaderSettingsSnapshot,
  readerPageTurnStyle,
  type ReaderPageTurnStyle,
} from '../../../common/reading/ReaderSettingsState';
import {
  ReadingSurface,
  type ReadingSurfacePageFragment,
  type ReaderDynamicHighlightRect,
} from './ReadingSurface';
import { ReaderPageChromeSnapshot, type ReaderFacingChapter } from '../presentation/ReaderPageChromeModel';
import type { ReaderBookmarkRibbonFrame, ReaderPageBookmarkMode, ReaderPageBookmarkSnapshot } from '../presentation/ReaderBookmarkProjection';
import type { BookTurnTexturePage } from './BookTurnTextureCapture';

// A cover page casts contact occlusion onto the newly revealed paper directly
// to the right of its trailing edge. These semantic lighting values are kept
// together so cover modes do not invent independent direction-specific shade.
const COVER_OCCLUSION_RADIUS_VP = 16;
const COVER_OCCLUSION_OFFSET_X_VP = 6;

/**
 * Immutable-by-convention input for one already measured physical page.
 *
 * Paragraph/physical-page producers and the session durable progress owner
 * supply admitted facts; LocalReadingExperience owns their page publication.
 * This stage places retained presentation models next to one another for the
 * selected flat-page transition.
 */
export class ReaderPageTurnRenderPage implements BookTurnTexturePage {
  /** Stable mounted ArkUI subtree ID used only by ComponentSnapshot. */
  identity: string;
  /** Visual-content identity stored beside the native texture handle. */
  textureIdentity: string;
  /** Owner epoch used to invalidate ArkUI props without changing the stable snapshot ID. */
  renderRevision: number;
  chapterTitle: string;
  showChapterTitle: boolean;
  fragments: ReadingSurfacePageFragment[];
  appearance: ReaderAppearanceSnapshot | undefined;
  bookmark: ReaderPageBookmarkSnapshot | undefined;
  facingChapter: ReaderFacingChapter | undefined;
  chapterIndex: number;
  bottomJustifyGap: number;
  readonly chrome: ReaderPageChromeSnapshot;

  constructor(
    identity: string,
    textureIdentity: string,
    renderRevision: number,
    chapterTitle: string,
    showChapterTitle: boolean,
    fragments: ReadingSurfacePageFragment[],
    bottomJustifyGap: number = 0,
    chrome: ReaderPageChromeSnapshot = new ReaderPageChromeSnapshot(),
    appearance?: ReaderAppearanceSnapshot,
    bookmark?: ReaderPageBookmarkSnapshot,
    facingChapter?: ReaderFacingChapter,
    chapterIndex: number = -1,
  ) {
    this.identity = identity;
    this.textureIdentity = textureIdentity;
    this.renderRevision = renderRevision;
    this.chapterTitle = chapterTitle;
    this.showChapterTitle = showChapterTitle;
    this.fragments = fragments;
    this.appearance = appearance;
    this.bookmark = bookmark;
    this.facingChapter = facingChapter;
    this.chapterIndex = chapterIndex;
    this.bottomJustifyGap = bottomJustifyGap;
    this.chrome = chrome;
  }
}

export type ReaderPageTurnStageDirection = 'previous' | 'next';
/**
 * Physical page slots are deliberately independent from page roles.  A page
 * may move from adjacent to current after a commit, but its ArkUI subtree must
 * stay mounted in the same slot so the commit cannot expose an empty tree.
 */
export type ReaderPageTurnSlot = 'a' | 'b';
export const READER_PAGE_TURN_SLOT_A = 'reader-page-slot-a';
export const READER_PAGE_TURN_SLOT_B = 'reader-page-slot-b';

/**
 * One stage slot with individually reactive inputs.
 *
 * ArkUI V1 parameterized @Builder functions copy complex objects by value;
 * forwarding ReaderPageTurnRenderPage through that path and then mounting a
 * child @Component can leave the first frame permanently bound to the empty
 * wrapper. A real component keeps each field on ArkUI's normal @Prop update
 * path and makes the stage safe for both the current and adjacent pages.
 */
@Component
struct ReaderPageTurnSurface {
  /** Semantic page identity; retained for diagnostics/content revisions. */
  @Prop pageIdentity: string = '';
  @Prop transitionChapterIndex: number = -1;
  @Prop staticSnapshotId: string = '';
  @Prop highlightTextureIdentity: string = '';
  onDynamicHighlights: (identity: string, rects: ReaderDynamicHighlightRect[]) => void =
    (_identity: string, _rects: ReaderDynamicHighlightRect[]): void => {};
  /** Monotonic owner revision used to acknowledge a promoted page frame. */
  @Prop @Watch('onRenderRevisionChanged') renderRevision: number = 0;
  /** Stable physical slot identity used by ArkUI component reconciliation. */
  @Prop slotIdentity: string = '';
  @Prop chapterTitle: string = '';
  @Prop showChapterTitle: boolean = false;
  pageFragmentsProvider: () => ReadingSurfacePageFragment[] = (): ReadingSurfacePageFragment[] => [];
  @Prop layout: ReaderReadingLayoutSnapshot = createDefaultReaderReadingLayout();
  @Prop appearance: ReaderAppearanceSnapshot = createDefaultReaderAppearanceSnapshot();
  @Prop facingChapter: ReaderFacingChapter | undefined = undefined;
  @Prop bookmark: ReaderPageBookmarkSnapshot | undefined = undefined;
  @Prop bookmarkMode: ReaderPageBookmarkMode | undefined = undefined;
  @Prop bookmarkOpacity: number | undefined = undefined;
  @Prop bookmarkRibbon: ReaderBookmarkRibbonFrame | undefined = undefined;
  @Prop bookmarkRibbonHidden: boolean = false;
  @Prop bookmarkPaperTop: number | undefined = undefined;
  @Prop translateX: number = 0;
  @Prop shadowStrength: number = 0;
  @Prop compositorIsolation: boolean = false;
  @Prop pageVisible: boolean = true;
  @Prop layerOrder: number = 0;
  @Prop ttsHighlightStart: number | undefined = undefined;
  @Prop ttsHighlightEnd: number | undefined = undefined;
  @Prop autoPageHighlightStart: number | undefined = undefined;
  @Prop autoPageHighlightEnd: number | undefined = undefined;
  @Prop bottomJustifyGap: number = 0;
  @Prop longPressSelectText: boolean = false;
  selectionInputCurrent: (() => boolean) | undefined = undefined;
  quoteCardAction: ReaderQuoteCardAction | undefined = undefined;
  onSelectionActivity: ((owner: string, active: boolean) => void) | undefined = undefined;
  @Prop pageChrome: ReaderPageChromeSnapshot = new ReaderPageChromeSnapshot();
  @Prop chromeTopTranslateY: number = 0;
  /** This exact revision reached the resident slot; not a paint/display fence. */
  onContentReady: (revision: number) => void = (_revision: number): void => {};
  /** Scheduling acknowledgement only; never evidence of physical scanout. */
  onPresented: (revision: number) => void = (_revision: number): void => {};
  private mounted: boolean = false;
  private lifecycle: number = 0;
  private frameGeneration: number = 0;

  aboutToAppear(): void {
    this.mounted = true;
    this.lifecycle += 1;
    this.onRenderRevisionChanged();
  }

  aboutToDisappear(): void {
    this.mounted = false;
    this.lifecycle += 1;
    this.frameGeneration += 1;
  }

  private onRenderRevisionChanged(): void {
    if (!this.mounted) return;
    const revision = this.renderRevision;
    const lifecycle = this.lifecycle;
    const frameGeneration = ++this.frameGeneration;
    const pageIdentity = this.pageIdentity;
    const slotIdentity = this.slotIdentity;
    this.onContentReady(revision);
    // Keep content admission separate from the following scheduling callback.
    this.getUIContext().postFrameCallback(new ReaderUIFrameCallback((): void => {
      if (!this.mounted || lifecycle !== this.lifecycle || frameGeneration !== this.frameGeneration ||
        revision !== this.renderRevision || pageIdentity !== this.pageIdentity || slotIdentity !== this.slotIdentity) return;
      this.onPresented(revision);
    }));
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      Stack({ alignContent: Alignment.TopStart }) {
        ReadingSurface({
          transitionBodyId: readerTransitionsEnabled() ? this.slotIdentity + ':transition-body' : '',
          transitionChapterIndex: this.transitionChapterIndex,
          chapterTitle: this.chapterTitle,
          showChapterTitle: this.showChapterTitle,
          fragmentsProvider: (): ReadingSurfacePageFragment[] => this.pageFragmentsProvider(),
          contentRevision: this.renderRevision,
          staticSnapshotId: this.staticSnapshotId,
          highlightTextureIdentity: this.highlightTextureIdentity,
          onDynamicHighlights: this.onDynamicHighlights,
          layout: this.layout,
          appearance: this.appearance,
          facingChapter: this.facingChapter,
          bookmark: this.bookmark,
          bookmarkMode: this.bookmarkMode,
          bookmarkOpacity: this.bookmarkOpacity,
          bookmarkRibbon: this.bookmarkRibbon,
          bookmarkRibbonHidden: this.bookmarkRibbonHidden,
          bookmarkPaperTop: this.bookmarkPaperTop,
          ttsHighlightStart: this.ttsHighlightStart,
          ttsHighlightEnd: this.ttsHighlightEnd,
          autoPageHighlightStart: this.autoPageHighlightStart,
          autoPageHighlightEnd: this.autoPageHighlightEnd,
          bottomJustifyGap: this.bottomJustifyGap,
          longPressSelectText: this.longPressSelectText,
          selectionInputCurrent: (): boolean => this.selectionInputCurrent?.() !== false,
          quoteCardAction: this.quoteCardAction,
          onSelectionActivity: this.onSelectionActivity,
          pageChrome: this.pageChrome,
          chromeTopTranslateY: this.chromeTopTranslateY,
        });
      }
      .width('100%')
      .height('100%');
    }
    .width('100%')
    .height('100%')
    // Never key the mounted subtree by current/next/previous role.  Role keys
    // cause a successful promotion to unmount the destination page and mount
    // a fresh current page, creating a transparent/empty frame in between.
    .id(this.slotIdentity.length > 0 ? this.slotIdentity : this.pageIdentity)
    .opacity(this.pageVisible ? 1 : 0)
    .enabled(this.pageVisible)
    .hitTestBehavior(this.pageVisible ? HitTestMode.Default : HitTestMode.None)
    .accessibilityLevel(this.pageVisible ? 'auto' : 'no-hide-descendants')
    .zIndex(this.layerOrder)
    .renderGroup(this.compositorIsolation)
    // Keep content coordinates aligned with the stage; bookmark-pull top clipping
    // is applied via clipShape on the stage without shifting child bounds.
    .translate({ x: this.translateX })
    .shadow(this.shadowStrength > 0.001 ? {
      radius: COVER_OCCLUSION_RADIUS_VP * this.shadowStrength * readerWindowMetrics().densityPixels,
      color: this.shadowColor(),
      offsetX: COVER_OCCLUSION_OFFSET_X_VP * this.shadowStrength * readerWindowMetrics().densityPixels,
      offsetY: 0,
    } : undefined);
  }

  private shadowColor(): string {
    const shade = readerThemeDefinition(this.appearance.activeTheme).turnShadow;
    const maxAlpha = Number.parseInt(shade.slice(1, 3), 16);
    const alpha = Math.round(Math.max(0, Math.min(1, this.shadowStrength)) * maxAlpha);
    return `#${alpha.toString(16).padStart(2, '0')}${shade.slice(3)}`;
  }

}

/**
 * Presentation-only stage for all admitted page-transition modes.
 *
 * The owner supplies both gesture offset and live viewport width. This
 * component deliberately has no gesture, animation, pagination, Core command,
 * or progress side effect. In `none` mode, with an invalid width, or without
 * the requested adjacent page, it paints exactly the current page.
 */
@Component
export struct ReaderPageTurnStage {
  // A primitive revision invalidates content. Providers avoid ArkUI V1
  // deep-copying full page arrays every time the gesture offset changes.
  @Prop contentRevision: number = 0;
  @Prop bookmarkPresentationRevision: number = 0;
  currentPageProvider: () => ReaderPageTurnRenderPage = (): ReaderPageTurnRenderPage => this.emptyPage;
  previousPageProvider: () => ReaderPageTurnRenderPage | undefined = (): ReaderPageTurnRenderPage | undefined => undefined;
  nextPageProvider: () => ReaderPageTurnRenderPage | undefined = (): ReaderPageTurnRenderPage | undefined => undefined;
  /** Short stable ID used only to snapshot the live simulation page. */
  @Prop currentPageSnapshotId: string = '';
  /** Slot currently owning the logical current page. */
  @Prop currentPageSlot: ReaderPageTurnSlot = 'a';
  @Prop pageTurnStyle: ReaderPageTurnStyle = readerPageTurnStyle(createDefaultReaderSettingsSnapshot());
  @Prop turnDirection: ReaderPageTurnStageDirection | undefined = undefined;
  @Prop offsetX: number = 0;
  @Prop viewportWidth: number = 0;
  @Prop translateY: number = 0;
  @Prop bookmarkPaperTop: number | undefined = undefined;
  @Prop bookmarkPullActive: boolean = false;
  @Prop bookmarkRibbonHidden: boolean = false;
  @Prop topInfoMovesWithPage: boolean = false;
  @Prop bookmarkMode: ReaderPageBookmarkMode | undefined = undefined;
  @Prop bookmarkOpacity: number | undefined = undefined;
  @Prop bookmarkRibbon: ReaderBookmarkRibbonFrame | undefined = undefined;
  @Prop layout: ReaderReadingLayoutSnapshot = createDefaultReaderReadingLayout();
  @Prop appearance: ReaderAppearanceSnapshot = createDefaultReaderAppearanceSnapshot();
  @Prop ttsHighlightStart: number | undefined = undefined;
  @Prop ttsHighlightEnd: number | undefined = undefined;
  @Prop autoPageHighlightStart: number | undefined = undefined;
  @Prop autoPageHighlightEnd: number | undefined = undefined;
  @Prop longPressSelectText: boolean = false;
  selectionInputCurrent: (() => boolean) | undefined = undefined;
  quoteCardAction: ReaderQuoteCardAction | undefined = undefined;
  onSelectionActivity: ((owner: string, active: boolean) => void) | undefined = undefined;
  onCurrentPageContentReady: (revision: number) => void = (_revision: number): void => {};
  /** Optional scheduling acknowledgement, not a compositor/display fence. */
  onCurrentPagePresented: (revision: number) => void = (_revision: number): void => {};

  private slotPageA: ReaderPageTurnRenderPage | undefined = undefined;
  private slotPageB: ReaderPageTurnRenderPage | undefined = undefined;
  private renderPagesRevision: number = -1;
  private renderBookmarkRevision: number = -1;
  private cachedCurrentPage: ReaderPageTurnRenderPage | undefined = undefined;
  private cachedPreviousPage: ReaderPageTurnRenderPage | undefined = undefined;
  private cachedNextPage: ReaderPageTurnRenderPage | undefined = undefined;
  private emptyPage: ReaderPageTurnRenderPage = new ReaderPageTurnRenderPage('', '', 0, '', false, []);

  @State private stageWidth: number = 0;
  @State private stageHeight: number = 0;

  onDynamicHighlights: (identity: string, rects: ReaderDynamicHighlightRect[]) => void =
    (_identity: string, _rects: ReaderDynamicHighlightRect[]): void => {};

  private vpToPx(): number {
    try {
      const px = this.getUIContext().vp2px(1);
      return Number.isFinite(px) && px > 0 ? px : 1;
    } catch (_error) {
      return 1;
    }
  }

  private bookmarkPullClipShape(): PathShape | undefined {
    const clipTop = this.bookmarkClipTop();
    const edgeFactor = this.bookmarkEdgeFactor();
    if (!this.bookmarkPullActive || (clipTop <= 0 && edgeFactor <= 0)) return undefined;
    const widthVp = this.stageWidth > 0 ? this.stageWidth : this.viewportWidth;
    const heightVp = this.stageHeight;
    if (widthVp <= 0 || heightVp <= 0) return undefined;
    const unit = this.vpToPx();
    const w = widthVp * unit;
    const top = Math.max(0, clipTop) * unit;
    const h = Math.max(0, heightVp * unit - top);
    if (h <= 0) return undefined;
    const r = Math.min(w / 2, h / 2, 14 * edgeFactor * unit);
    if (r > 0.5) {
      return new PathShape().commands(
        `M 0 ${top + r} A ${r} ${r} 0 0 1 ${r} ${top} H ${w - r} A ${r} ${r} 0 0 1 ${w} ${top + r} V ${top + h} H 0 Z`,
      );
    }
    return new PathShape().commands(`M 0 ${top} H ${w} V ${top + h} H 0 Z`);
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      this.pageSurface('a');
      this.pageSurface('b');
      if (this.bookmarkPullActive) {
        Stack()
          .width('100%').height(1)
          .position({ x: 0, y: this.bookmarkClipTop() })
          .backgroundColor(readerThemeDefinition(this.appearance.activeTheme).scheme === 'day' ?
            '#2E2B241D' : '#33ECE8E0')
          .opacity(this.bookmarkEdgeFactor()).zIndex(2)
          .id('reader-bookmark-paper-edge').hitTestBehavior(HitTestMode.None).accessibilityLevel('no');
      }
    }
    .width('100%')
    .height('100%')
    .onAreaChange((_old: Area, area: Area): void => {
      const width = typeof area.width === 'number' ? area.width : 0;
      const height = typeof area.height === 'number' ? area.height : 0;
      if (width > 0 && width !== this.stageWidth) this.stageWidth = width;
      if (height > 0 && height !== this.stageHeight) this.stageHeight = height;
    })
    .translate({ y: this.translateY })
    .clip(false)
    .clipShape(this.bookmarkPullClipShape());
  }

  @Builder
  private pageSurface(slot: ReaderPageTurnSlot) {
    ReaderPageTurnSurface({
      pageIdentity: this.slotPage(slot).identity,
      transitionChapterIndex: readerTransitionsEnabled() ? this.slotPage(slot).chapterIndex : -1,
      slotIdentity: this.slotIdentity(slot),
      staticSnapshotId: this.slotSnapshotId(slot),
      highlightTextureIdentity: this.slotPage(slot).textureIdentity,
      onDynamicHighlights: this.onDynamicHighlights,
      renderRevision: this.slotPage(slot).renderRevision,
      onContentReady: (revision: number): void => this.slotContentReady(slot, revision),
      onPresented: (revision: number): void => this.slotPresented(slot, revision),
      chapterTitle: this.slotPage(slot).chapterTitle,
      showChapterTitle: this.slotPage(slot).showChapterTitle,
      bottomJustifyGap: this.slotPage(slot).bottomJustifyGap,
      pageChrome: this.slotPage(slot).chrome,
      chromeTopTranslateY: this.topInfoMovesWithPage ? 0 : -this.translateY,
      pageFragmentsProvider: (): ReadingSurfacePageFragment[] => this.slotPage(slot).fragments,
      layout: this.layout,
      appearance: resolveMeasuredReaderAppearanceSnapshot(this.slotPage(slot).appearance, this.appearance),
      facingChapter: this.slotPage(slot).facingChapter,
      bookmark: this.slotPage(slot).bookmark,
      bookmarkMode: this.currentPageSlot === slot && this.turnDirection === undefined ? this.bookmarkMode : undefined,
      bookmarkOpacity: this.currentPageSlot === slot && this.turnDirection === undefined ? this.bookmarkOpacity : undefined,
      bookmarkRibbon: this.currentPageSlot === slot && this.turnDirection === undefined ? this.bookmarkRibbon : undefined,
      bookmarkRibbonHidden: this.currentPageSlot === slot && this.bookmarkRibbonHidden,
      bookmarkPaperTop: this.currentPageSlot === slot && this.bookmarkPullActive &&
        this.offsetX === 0 && this.turnDirection === undefined ? this.bookmarkPaperTop : undefined,
      longPressSelectText: this.currentPageSlot === slot && this.longPressSelectText,
      selectionInputCurrent: (): boolean => this.currentPageSlot === slot && this.selectionInputCurrent?.() !== false,
      quoteCardAction: this.quoteCardAction,
      onSelectionActivity: this.onSelectionActivity,
      translateX: this.slotX(slot),
      pageVisible: this.slotVisible(slot),
      layerOrder: this.slotLayer(slot),
      shadowStrength: this.slotShadow(slot),
      // Keep idle pages in the parent stacking context so sibling controls
      // can occlude them; isolate only while an active turn is presented.
      compositorIsolation: this.hasActiveTurn(),
      ttsHighlightStart: this.currentPageSlot === slot ? this.ttsHighlightStart : undefined,
      ttsHighlightEnd: this.currentPageSlot === slot ? this.ttsHighlightEnd : undefined,
      autoPageHighlightStart: this.currentPageSlot === slot ? this.autoPageHighlightStart : undefined,
      autoPageHighlightEnd: this.currentPageSlot === slot ? this.autoPageHighlightEnd : undefined,
    });
  }

  private bookmarkEdgeFactor(): number {
    return this.bookmarkPullActive && this.translateY > 0 && this.offsetX === 0 &&
      this.turnDirection === undefined ? Math.min(1, this.translateY / 18) : 0;
  }

  private bookmarkClipTop(): number {
    return this.bookmarkPullActive && this.offsetX === 0 && this.turnDirection === undefined ?
      this.bookmarkPaperTop ?? 0 : 0;
  }

  private slotPage(slot: ReaderPageTurnSlot): ReaderPageTurnRenderPage {
    let page = slot === 'a' ? this.slotPageA : this.slotPageB;
    if (slot === this.currentPageSlot) {
      page = this.currentRenderPage();
    } else {
      // Native/none still rotate the same two physical slots. Keep an
      // already-bound outgoing page hidden instead of clearing all its text
      // and rebuilding it on the next promotion. Do not prepare a spare page
      // for these modes; only the current slot can publish an acknowledgement.
      if (!this.hasLiveTurnWidth()) return page ?? this.emptyPage;
      // Keep the outgoing physical page after promotion. Replacing it with
      // speculative NEXT while idle forces a second full rebind on reversal.
      const adjacent = this.turnDirection === 'previous' ? this.adjacentRenderPage('previous') :
        (this.turnDirection === 'next' ? this.adjacentRenderPage('next') : undefined);
      if (adjacent !== undefined) page = adjacent;
      else if (page === undefined) page = this.adjacentRenderPage('next') ?? this.adjacentRenderPage('previous');
    }
    if (slot === 'a') this.slotPageA = page;
    else this.slotPageB = page;
    return page ?? this.emptyPage;
  }

  private refreshRenderPages(): void {
    const revision = this.contentRevision;
    if (revision === this.renderPagesRevision && this.bookmarkPresentationRevision === this.renderBookmarkRevision &&
      this.cachedCurrentPage !== undefined) return;
    this.cachedCurrentPage = revision >= 0 ? this.currentPageProvider() : this.emptyPage;
    this.cachedPreviousPage = revision >= 0 ? this.previousPageProvider() : undefined;
    this.cachedNextPage = revision >= 0 ? this.nextPageProvider() : undefined;
    this.renderPagesRevision = revision;
    this.renderBookmarkRevision = this.bookmarkPresentationRevision;
  }

  private currentRenderPage(): ReaderPageTurnRenderPage {
    this.refreshRenderPages();
    return this.cachedCurrentPage ?? this.emptyPage;
  }

  private adjacentRenderPage(direction: ReaderPageTurnStageDirection): ReaderPageTurnRenderPage | undefined {
    this.refreshRenderPages();
    return direction === 'previous' ? this.cachedPreviousPage : this.cachedNextPage;
  }

  private slotIdentity(slot: ReaderPageTurnSlot): string {
    return slot === 'a' ? READER_PAGE_TURN_SLOT_A : READER_PAGE_TURN_SLOT_B;
  }

  private slotSnapshotId(slot: ReaderPageTurnSlot): string {
    // ComponentSnapshot resolves an element ID, not the current-page role.
    // Keep a unique ID on each mounted static subtree; transferring one ID
    // between slots can resolve the hidden empty reserve after promotion.
    return this.currentPageSnapshotId.length > 0 ? `${this.currentPageSnapshotId}-${slot}` : '';
  }

  private slotContentReady(slot: ReaderPageTurnSlot, revision: number): void {
    if (slot === this.currentPageSlot && revision === this.currentRenderPage().renderRevision) {
      this.onCurrentPageContentReady(revision);
    }
  }

  private slotPresented(slot: ReaderPageTurnSlot, revision: number): void {
    if (slot === this.currentPageSlot && revision === this.currentRenderPage().renderRevision) {
      this.onCurrentPagePresented(revision);
    }
  }

  private hasActiveTurn(): boolean {
    return this.hasLiveTurnWidth() && ((this.turnDirection === 'previous' && this.adjacentRenderPage('previous') !== undefined) ||
      (this.turnDirection === 'next' && this.adjacentRenderPage('next') !== undefined));
  }

  private slotVisible(slot: ReaderPageTurnSlot): boolean {
    return slot === this.currentPageSlot || this.hasActiveTurn();
  }

  private slotX(slot: ReaderPageTurnSlot): number {
    if (!this.hasActiveTurn()) return 0;
    if (slot === this.currentPageSlot) {
      return this.pageTurnStyle === 'cover' && this.turnDirection === 'previous' ? 0 : this.offsetX;
    }
    if (this.pageTurnStyle === 'cover' && this.turnDirection === 'next') return 0;
    return this.offsetX + (this.turnDirection === 'previous' ? -this.viewportWidth : this.viewportWidth);
  }

  private slotLayer(slot: ReaderPageTurnSlot): number {
    const adjacentOnTop = this.hasActiveTurn() && this.pageTurnStyle === 'cover' &&
      this.turnDirection === 'previous';
    return (slot === this.currentPageSlot) !== adjacentOnTop ? 1 : 0;
  }

  private slotShadow(slot: ReaderPageTurnSlot): number {
    if (!this.hasActiveTurn() || this.pageTurnStyle !== 'cover' || this.slotLayer(slot) === 0) return 0;
    return this.coverOcclusionStrength();
  }

  private hasLiveTurnWidth(): boolean {
    return (this.pageTurnStyle === 'slide' || this.pageTurnStyle === 'cover') &&
      Number.isFinite(this.viewportWidth) && this.viewportWidth > 0;
  }

  private turnProgress(): number {
    return Math.max(0, Math.min(1, Math.abs(this.offsetX) / this.viewportWidth));
  }

  private coverOcclusionStrength(): number {
    const progress = this.turnProgress();
    // The moving edge is clipped at both endpoints. Fade the occlusion there
    // and peak around mid-turn, where the revealed seam is most exposed.
    return 4 * progress * (1 - progress);
  }

}
