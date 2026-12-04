import { readerKeyboardViewport } from '../../../ui/layout/ReaderKeyboardGeometry';
import { readerWindowMetrics } from '../../../ui/foundation/ReaderWindowEnvironment';
import { ReaderRectVp, readerVisualSafeBottom, readerVisualSafeRight, readerVisualSafeTop } from '../../../ui/foundation/ReaderWindowMetrics';
import {
  ReaderControlGeometry, ReaderControlMotionFrameCache, type ReaderControlMotionFrame,
} from './ReaderControlMotionGeometry';
import type { ReaderControlPanelRuntimeEnvironment } from './ReaderControlPanelRuntimeHost';
import { readerControlDockLeft } from '../../../common/reading/ReaderControlPlacement';
import type { ReaderControlLocation } from './ReaderControlSessionState';
import { readerControlIslandHeight, type ReaderControlContentBudget, type ReaderControlLayoutSnapshot } from './ReaderLayoutGeometry';

export interface ReaderControlLayoutGeometryHost {
  readonly contentLocation: () => ReaderControlLocation;
  readonly baseContentLocation: () => ReaderControlLocation;
  readonly nativeMotionActive: () => boolean;
  readonly rootScreenX: () => number;
  readonly rootScreenY: () => number;
  readonly launchFrame: () => ReaderControlMotionFrame;
}

export class ReaderControlPanelLayoutGeometry {
  private readonly panel: ReaderControlPanelRuntimeEnvironment;
  private readonly host: ReaderControlLayoutGeometryHost;
  private directBudgetSource: ReaderControlContentBudget | undefined = undefined;
  private directBudget: ReaderControlContentBudget | undefined = undefined;
  private directBudgetAvailable: number = 0;
  private motionFrameCache: ReaderControlMotionFrameCache = new ReaderControlMotionFrameCache();
  private baseMotionFrameCache: ReaderControlMotionFrameCache = new ReaderControlMotionFrameCache();
  private directSheetMotionFrameCache: ReaderControlMotionFrameCache = new ReaderControlMotionFrameCache();
  private quickGeometryMode: boolean | undefined = undefined;
  private quickGeometry: ReaderControlGeometry | undefined = undefined;

  constructor(panel: ReaderControlPanelRuntimeEnvironment,
    host: ReaderControlLayoutGeometryHost) {
    this.panel = panel;
    this.host = host;
  }

  isExpanded(): boolean {
    return this.panel.minimum.layout().isExpanded();
  }

  basePanelHeight(): number {
    return readerControlIslandHeight(this.panel.minimum.baseLayout().fullPanelHeight);
  }

  baseDockLeft(): number {
    const layout = this.panel.minimum.baseLayout();
    return readerControlDockLeft(layout.viewportWidth, layout.fullPanelWidth, layout.fullPanelLeftGap,
      layout.fullPanelRightGap, this.panel.paint().dockAlignment);
  }

  baseDockTop(): number {
    const layout = this.panel.minimum.baseLayout();
    return layout.viewportHeight - layout.dockBottomGap - this.basePanelHeight();
  }

  baseLayoutFrame(): ReaderControlMotionFrame {
    if (this.launchPresented()) return this.host.launchFrame();
    const layout = this.panel.minimum.baseLayout();
    const expansion = this.directSheetVisible() ? 0 : this.panel.paint().visualExpansionProgress;
    const island = this.host.baseContentLocation().level === 'secondary' ? 'module' : 'home';
    return this.baseMotionFrameCache.sample(1, expansion, layout.fullPanelWidth, this.basePanelHeight(),
      layout.dockBottomGap, this.basePanelHeight(),
      this.directSheetVisible() ? 0 : this.panel.paint().motionOffsetY,
      layout.contentBudget, island, this.panel.facts().geometry.reduceMotion);
  }

  directSheetHeight(): number { return this.sheetHeight(this.panel.minimum.directSheetLayout()); }

  private sheetHeight(layout: ReaderControlLayoutSnapshot): number {
    const safeTop = readerVisualSafeTop(readerWindowMetrics());
    return layout.isExpanded() ? Math.max(0, layout.viewportHeight - this.directSheetBottom() - Math.max(12, safeTop)) :
      Math.min(layout.viewportHeight * .78, Math.max(0, layout.viewportHeight - safeTop));
  }

  directSheetLeft(): number {
    const layout = this.panel.minimum.directSheetLayout();
    if (layout.isExpanded()) {
      return Math.max(0, layout.viewportWidth - layout.fullPanelWidth - Math.max(12, readerVisualSafeRight(readerWindowMetrics())));
    }
    return readerControlDockLeft(layout.viewportWidth, layout.fullPanelWidth, layout.fullPanelLeftGap,
      layout.fullPanelRightGap, this.panel.paint().dockAlignment);
  }

  directSheetTop(): number {
    return this.panel.minimum.directSheetLayout().viewportHeight - this.directSheetBottom() - this.directSheetHeight();
  }

  directSheetBottom(): number {
    return this.panel.minimum.directSheetLayout().isExpanded() ? Math.max(12, readerVisualSafeBottom(readerWindowMetrics())) : 0;
  }

  directSheetVisible(): boolean {
    return this.sheetPresentation() && (this.panel.paint().visualVisibilityProgress > 0 || this.panel.paint().controlPresented);
  }

  directSheetLayoutFrame(): ReaderControlMotionFrame {
    const layout = this.panel.minimum.directSheetLayout();
    const height = this.directSheetHeight();
    return this.directSheetMotionFrameCache.sample(1, 1, layout.fullPanelWidth, height,
      this.directSheetBottom(), this.basePanelHeight(), 0, this.directSheetBudget(layout, height),
      'legacy', this.panel.facts().geometry.reduceMotion);
  }

  layoutFrame(): ReaderControlMotionFrame {
    const measureOpenEndpoint = this.sheetPresentation() || this.host.nativeMotionActive() || !this.panel.paint().controlPresented;
    return this.activeFrame(measureOpenEndpoint ? 1 : this.panel.paint().visualVisibilityProgress);
  }

  frame(): ReaderControlMotionFrame {
    return this.activeFrame(this.panel.paint().visualVisibilityProgress);
  }

  private sheetPresentation(): boolean {
    return this.panel.facts().geometry.directSheet && this.panel.paint().visualDirectSheet;
  }

  private activeFrame(visibility: number): ReaderControlMotionFrame {
    if (this.launchPresented()) return this.host.launchFrame();
    const layout = this.panel.minimum.layout();
    const paint = this.panel.paint();
    const height = this.controlPanelHeight();
    const quickHeight = this.controlQuickHeight();
    const reduceMotion = this.panel.facts().geometry.reduceMotion;
    if (this.sheetPresentation()) {
      return this.motionFrameCache.sample(visibility, 1, layout.fullPanelWidth, height,
        this.directSheetBottom(), quickHeight, 0, this.directSheetBudget(layout, height), 'legacy', reduceMotion);
    }
    const island = this.host.contentLocation().level === 'secondary' ? 'module' : 'home';
    return this.motionFrameCache.sample(visibility, paint.visualExpansionProgress, layout.fullPanelWidth,
      height, layout.dockBottomGap, quickHeight, paint.motionOffsetY, layout.contentBudget, island, reduceMotion);
  }

  private launchPresented(): boolean {
    const launch = this.panel.facts().launch;
    return launch.sample !== undefined && (launch.ownsControls || launch.recovering);
  }

  private directSheetBudget(layout: ReaderControlLayoutSnapshot, height: number): ReaderControlContentBudget | undefined {
    const source = layout.contentBudget;
    if (source === undefined) return undefined;
    const safeBottom = layout.isExpanded() ? 0 : readerVisualSafeBottom(readerWindowMetrics());
    const contentHeight = Math.max(0, source.fullContentHeightVp + height - layout.fullPanelHeight - safeBottom);
    if (this.directBudgetSource !== source || this.directBudgetAvailable !== contentHeight) {
      this.directBudgetSource = source;
      this.directBudgetAvailable = contentHeight;
      this.directBudget = {
        key: source.key,
        quickContentHeightVp: source.quickContentHeightVp,
        fullContentHeightVp: contentHeight,
        brightnessContentHeightVp: source.brightnessContentHeightVp,
        navigationHeightVp: source.navigationHeightVp,
        headerHeightVp: source.headerHeightVp,
        brightnessAutoHeightVp: source.brightnessAutoHeightVp,
        brightnessAutoWidthVp: source.brightnessAutoWidthVp,
      };
    }
    return this.directBudget;
  }

  controlPanelHeight(): number {
    const layout = this.panel.minimum.layout();
    return this.sheetPresentation() ? this.sheetHeight(layout) : readerControlIslandHeight(layout.fullPanelHeight);
  }

  controlQuickHeight(): number {
    if (!this.panel.paint().visualDirectSheet) return this.controlPanelHeight();
    const currentQuickHeight = this.panel.minimum.layout().quickPanelHeight;
    if (currentQuickHeight !== undefined) return currentQuickHeight;
    // Both device layouts retain the full 190vp Quick content above the
    // navigation row. Only a genuinely short window limits that endpoint.
    const expanded = this.isExpanded();
    if (this.quickGeometry === undefined || this.quickGeometryMode !== expanded) {
      this.quickGeometry = new ReaderControlGeometry(expanded);
      this.quickGeometryMode = expanded;
    }
    const authored = this.quickGeometry.sheetH;
    return Math.min(Math.max(0, this.controlPanelHeight()), authored);
  }

  dockLeft(): number {
    const layout = this.panel.minimum.layout();
    if (this.sheetPresentation() && layout.isExpanded()) {
      return Math.max(0, layout.viewportWidth - layout.fullPanelWidth - Math.max(12, readerVisualSafeRight(readerWindowMetrics())));
    }
    return readerControlDockLeft(layout.viewportWidth, layout.fullPanelWidth, layout.fullPanelLeftGap,
      layout.fullPanelRightGap, this.panel.paint().dockAlignment);
  }

  dockTop(): number {
    const bottom = this.sheetPresentation() ? this.directSheetBottom() : this.panel.minimum.layout().dockBottomGap;
    return this.panel.minimum.layout().viewportHeight - bottom - this.controlPanelHeight();
  }

  presentedDockTop(): number {
    return this.dockTop() + this.panel.environment.editingOffset();
  }

  basePresentedDockTop(): number {
    return this.baseDockTop() + (this.directSheetVisible() ? 0 : this.panel.environment.editingOffset());
  }

  directSheetPresentedTop(): number {
    return this.directSheetTop() + (this.directSheetVisible() ? this.panel.environment.editingOffset() : 0);
  }

  baseContentEditingHeight(): number {
    return this.contentEditingHeight(this.baseLayoutFrame(), this.baseDockLeft(), this.basePresentedDockTop(),
      this.panel.paint().dockTranslateY);
  }

  directSheetContentEditingHeight(): number {
    return this.contentEditingHeight(this.directSheetLayoutFrame(), this.directSheetLeft(), this.directSheetPresentedTop(), 0);
  }

  private contentEditingHeight(frame: ReaderControlMotionFrame, left: number, top: number, translateY: number): number {
    const host = new ReaderRectVp(this.host.rootScreenX() + left + frame.content.x,
      this.host.rootScreenY() + top + translateY + frame.content.y, frame.content.width, frame.content.height);
    return readerKeyboardViewport(readerWindowMetrics(), host).rect.height;
  }

  editingRevealRegion(task: ReaderRectVp): ReaderRectVp {
    const direct = this.directSheetVisible();
    const frame = direct ? this.directSheetLayoutFrame() : this.baseLayoutFrame();
    const left = direct ? this.directSheetLeft() : this.baseDockLeft();
    const top = direct ? this.directSheetPresentedTop() : this.basePresentedDockTop();
    const translateY = direct ? this.panel.paint().directSheetTranslateY + this.panel.paint().dockTranslateY : frame.dock.translateY;
    const layout = direct ? this.panel.minimum.directSheetLayout() : this.panel.minimum.baseLayout();
    const shell = new ReaderRectVp(this.host.rootScreenX() + left + frame.shell.x,
      this.host.rootScreenY() + top + translateY + frame.shell.y,
      frame.shell.width, frame.shell.height);
    const viewport = readerKeyboardViewport(readerWindowMetrics(), new ReaderRectVp(this.host.rootScreenX(), this.host.rootScreenY(),
      layout.viewportWidth, layout.viewportHeight), shell);
    // Compact surfaces that fit above the IME move as one complete surface.
    // A tall Full surface cannot fit there: preserve its task region and let
    // the module allocate input/results/actions inside its visible viewport.
    return viewport.known && viewport.occluded && shell.height <= viewport.rect.height &&
      task.top >= shell.top - .5 && task.top + task.height <= shell.top + shell.height + .5 ? shell : task;
  }

  computeEditingOffset(delta: number): number {
    const direct = this.directSheetVisible();
    const frame = direct ? this.directSheetLayoutFrame() : this.baseLayoutFrame();
    const layout = direct ? this.panel.minimum.directSheetLayout() : this.panel.minimum.baseLayout();
    const dockTop = direct ? this.directSheetTop() : this.baseDockTop();
    const limit = Math.max(0, this.host.rootScreenY() + dockTop + frame.shell.y -
      readerKeyboardViewport(readerWindowMetrics(), new ReaderRectVp(this.host.rootScreenX(), this.host.rootScreenY(),
        layout.viewportWidth, layout.viewportHeight)).rect.top);
    return Math.min(0, Math.max(-limit, this.panel.environment.editingOffset() - delta));
  }
}
