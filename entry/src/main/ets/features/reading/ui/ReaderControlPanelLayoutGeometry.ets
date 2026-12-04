import { readerKeyboardViewport } from '../../../ui/layout/ReaderKeyboardGeometry';
import { readerWindowMetrics } from '../../../ui/foundation/ReaderWindowEnvironment';
import { ReaderRectVp, readerVisualSafeBottom, readerVisualSafeRight, readerVisualSafeTop } from '../../../ui/foundation/ReaderWindowMetrics';
import { ReaderControlGeometry } from './ReaderControlGeometry';
import { ReaderControlMotionFrameCache, type ReaderControlMotionFrame } from './ReaderControlMotionGeometry';
import type { ReaderControlPanelFacts } from './ReaderControlPanelNativeContract';
import type { ReaderControlMotionMinimum, ReaderControlPanelMotionPaint } from './ReaderControlPanelRuntimeTypes';
import { readerControlDockLeft } from '../../../common/reading/ReaderControlPlacement';
import type { ReaderControlLocation } from './ReaderControlSessionState';
import { readerControlIslandHeight, type ReaderControlContentBudget, type ReaderControlLayoutSnapshot } from './ReaderLayoutGeometry';

export interface ReaderControlLayoutGeometryHost {
  readonly facts: () => ReaderControlPanelFacts;
  readonly paint: () => ReaderControlPanelMotionPaint;
  readonly minimum: () => ReaderControlMotionMinimum;
  readonly editingOffset: () => number;
  readonly contentLocation: () => ReaderControlLocation;
  readonly baseContentLocation: () => ReaderControlLocation;
  readonly nativeMotionActive: () => boolean;
  readonly rootScreenX: () => number;
  readonly rootScreenY: () => number;
  readonly launchFrame: () => ReaderControlMotionFrame;
}

export class ReaderControlPanelLayoutGeometry {
  private readonly host: ReaderControlLayoutGeometryHost;
  private directBudgetSource: ReaderControlContentBudget | undefined = undefined;
  private directBudget: ReaderControlContentBudget | undefined = undefined;
  private directBudgetAvailable: number = 0;
  private motionFrameCache: ReaderControlMotionFrameCache = new ReaderControlMotionFrameCache();
  private baseMotionFrameCache: ReaderControlMotionFrameCache = new ReaderControlMotionFrameCache();
  private directSheetMotionFrameCache: ReaderControlMotionFrameCache = new ReaderControlMotionFrameCache();
  private quickEndpointCache: ReaderControlMotionFrameCache = new ReaderControlMotionFrameCache();
  private fullEndpointCache: ReaderControlMotionFrameCache = new ReaderControlMotionFrameCache();
  private quickGeometryMode: boolean | undefined = undefined;
  private quickGeometry: ReaderControlGeometry | undefined = undefined;

  constructor(host: ReaderControlLayoutGeometryHost) {
    this.host = host;
  }

  isExpanded(): boolean {
    return this.host.minimum().layout().isExpanded();
  }

  basePanelHeight(): number {
    const layout = this.host.minimum().baseLayout();
    if (this.host.facts().geometry.fixedIsland) return readerControlIslandHeight(layout.fullPanelHeight);
    if (layout.quickPanelHeight !== undefined) return layout.fullPanelHeight;
    return Math.min(Math.max(0, layout.fullPanelHeight), layout.isExpanded() ? 852 : 736);
  }

  baseQuickHeight(): number {
    if (this.host.facts().geometry.fixedIsland) return this.basePanelHeight();
    const layout = this.host.minimum().baseLayout();
    const currentQuickHeight = layout.quickPanelHeight;
    if (currentQuickHeight !== undefined) return currentQuickHeight;
    const expanded = layout.isExpanded();
    if (this.quickGeometry === undefined || this.quickGeometryMode !== expanded) {
      this.quickGeometry = new ReaderControlGeometry(expanded);
      this.quickGeometryMode = expanded;
    }
    return Math.min(Math.max(0, this.basePanelHeight()), this.quickGeometry.sheetH);
  }

  baseDockLeft(): number {
    const layout = this.host.minimum().baseLayout();
    return readerControlDockLeft(layout.viewportWidth, layout.fullPanelWidth, layout.fullPanelLeftGap,
      layout.fullPanelRightGap, this.host.paint().dockAlignment);
  }

  baseDockTop(): number {
    const layout = this.host.minimum().baseLayout();
    return layout.viewportHeight - layout.dockBottomGap - this.basePanelHeight();
  }

  baseLayoutFrame(): ReaderControlMotionFrame {
    const launch = this.host.facts().launch.sample;
    if (launch !== undefined && (this.host.facts().launch.ownsControls || this.host.facts().launch.recovering)) {
      return this.frame();
    }
    const layout = this.host.minimum().baseLayout();
    const expansion = this.directSheetVisible() ? 0 : this.host.paint().visualExpansionProgress;
    const island = this.host.facts().geometry.fixedIsland ?
      (this.host.baseContentLocation().level === 'secondary' ? 'module' : 'home') : 'legacy';
    return this.baseMotionFrameCache.sample(1, expansion, layout.fullPanelWidth, this.basePanelHeight(),
      layout.dockBottomGap, this.baseQuickHeight(),
      this.directSheetVisible() ? 0 : this.host.paint().motionOffsetY,
      layout.contentBudget, island, this.host.facts().geometry.reduceMotion);
  }

  directSheetWidth(): number {
    return this.host.minimum().directSheetLayout().fullPanelWidth;
  }

  directSheetHeight(): number {
    const layout = this.host.minimum().directSheetLayout();
    const safeTop = readerVisualSafeTop(readerWindowMetrics());
    return layout.isExpanded() ? Math.max(0, layout.viewportHeight - this.directSheetBottom() - Math.max(12, safeTop)) :
      Math.min(layout.viewportHeight * .78, Math.max(0, layout.viewportHeight - safeTop));
  }

  directSheetLeft(): number {
    const layout = this.host.minimum().directSheetLayout();
    if (layout.isExpanded()) {
      return Math.max(0, layout.viewportWidth - layout.fullPanelWidth - Math.max(12, readerVisualSafeRight(readerWindowMetrics())));
    }
    return readerControlDockLeft(layout.viewportWidth, layout.fullPanelWidth, layout.fullPanelLeftGap,
      layout.fullPanelRightGap, this.host.paint().dockAlignment);
  }

  directSheetTop(): number {
    return this.host.minimum().directSheetLayout().viewportHeight - this.directSheetBottom() - this.directSheetHeight();
  }

  directSheetBottom(): number {
    return this.host.minimum().directSheetLayout().isExpanded() ? Math.max(12, readerVisualSafeBottom(readerWindowMetrics())) : 0;
  }

  directSheetVisible(): boolean {
    return this.host.facts().geometry.directSheet && this.host.paint().visualDirectSheet &&
      (this.host.paint().visualVisibilityProgress > 0 || this.host.paint().controlPresented);
  }

  directSheetTranslation(): number {
    if (!this.directSheetVisible() || this.host.facts().geometry.reduceMotion) return 0;
    const layout = this.host.minimum().layout();
    return (1 - this.host.paint().visualExpansionProgress) * (layout.isExpanded() ? layout.viewportWidth - this.dockLeft() :
      this.controlPanelHeight() + this.directSheetBottom());
  }

  directSheetLayoutFrame(): ReaderControlMotionFrame {
    const layout = this.host.minimum().directSheetLayout();
    const height = this.directSheetHeight();
    return this.directSheetMotionFrameCache.sample(1, 1, layout.fullPanelWidth, height,
      this.directSheetBottom(), this.baseQuickHeight(), 0, this.directSheetBudget(layout, height),
      'legacy', this.host.facts().geometry.reduceMotion);
  }

  layoutFrame(): ReaderControlMotionFrame {
    const launch = this.host.facts().launch.sample;
    if (launch !== undefined && (this.host.facts().launch.ownsControls || this.host.facts().launch.recovering)) {
      return this.frame();
    }
    if (this.host.facts().geometry.directSheet && this.host.paint().visualDirectSheet) {
      const layout = this.host.minimum().layout();
      const height = this.controlPanelHeight();
      return this.motionFrameCache.sample(1, 1, layout.fullPanelWidth, height,
        this.directSheetBottom(), this.controlQuickHeight(), 0, this.directSheetBudget(layout, height),
        'legacy', this.host.facts().geometry.reduceMotion);
    }
    if (this.host.nativeMotionActive() || !this.host.paint().controlPresented) {
      return this.motionFrameCache.sample(1, this.host.paint().visualExpansionProgress,
        this.host.minimum().layout().fullPanelWidth, this.controlPanelHeight(), this.host.minimum().layout().dockBottomGap,
        this.controlQuickHeight(), this.host.paint().motionOffsetY, this.host.minimum().layout().contentBudget,
        this.host.facts().geometry.fixedIsland ? (this.host.contentLocation().level === 'secondary' ? 'module' : 'home') : 'legacy',
        this.host.facts().geometry.reduceMotion);
    }
    return this.frame();
  }

  frame(): ReaderControlMotionFrame {
    const launch = this.host.facts().launch.sample;
    if (launch !== undefined && (this.host.facts().launch.ownsControls || this.host.facts().launch.recovering)) {
      return this.host.launchFrame();
    }
    if (this.host.facts().geometry.directSheet && this.host.paint().visualDirectSheet) {
      const layout = this.host.minimum().layout();
      const height = this.controlPanelHeight();
      return this.motionFrameCache.sample(this.host.paint().visualVisibilityProgress, 1, layout.fullPanelWidth, height,
        this.directSheetBottom(), this.controlQuickHeight(), 0, this.directSheetBudget(layout, height),
        'legacy', this.host.facts().geometry.reduceMotion);
    }
    return this.motionFrameCache.sample(this.host.paint().visualVisibilityProgress, this.host.paint().visualExpansionProgress,
      this.host.minimum().layout().fullPanelWidth, this.controlPanelHeight(), this.host.minimum().layout().dockBottomGap,
      this.controlQuickHeight(), this.host.paint().motionOffsetY, this.host.minimum().layout().contentBudget,
      this.host.facts().geometry.fixedIsland ? (this.host.contentLocation().level === 'secondary' ? 'module' : 'home') : 'legacy',
      this.host.facts().geometry.reduceMotion);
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
    if (this.host.facts().geometry.directSheet && this.host.paint().visualDirectSheet) {
      const layout = this.host.minimum().layout();
      const safeTop = readerVisualSafeTop(readerWindowMetrics());
      return layout.isExpanded() ? Math.max(0, layout.viewportHeight - this.directSheetBottom() - Math.max(12, safeTop)) :
        Math.min(layout.viewportHeight * .78, Math.max(0, layout.viewportHeight - safeTop));
    }
    if (this.host.facts().geometry.fixedIsland) return readerControlIslandHeight(this.host.minimum().layout().fullPanelHeight);
    if (this.host.minimum().layout().quickPanelHeight !== undefined) return this.host.minimum().layout().fullPanelHeight;
    return Math.min(Math.max(0, this.host.minimum().layout().fullPanelHeight), this.isExpanded() ? 852 : 736);
  }

  controlQuickHeight(): number {
    if (this.host.facts().geometry.fixedIsland && !this.host.paint().visualDirectSheet) return this.controlPanelHeight();
    const currentQuickHeight = this.host.minimum().layout().quickPanelHeight;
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

  contentEndpointHeight(full: boolean): number {
    if (full && this.host.facts().geometry.directSheet && this.host.paint().visualDirectSheet) return this.frame().content.height;
    if (this.host.facts().geometry.fixedIsland) return this.frame().content.height;
    const cache = full ? this.fullEndpointCache : this.quickEndpointCache;
    return cache.sample(1, full ? 1 : 0, this.host.minimum().layout().fullPanelWidth,
      this.controlPanelHeight(), this.host.minimum().layout().dockBottomGap, this.controlQuickHeight(), 0,
      this.host.minimum().layout().contentBudget).content.height;
  }

  baseContentEndpointHeight(full: boolean): number {
    if (this.host.facts().geometry.fixedIsland) return this.baseLayoutFrame().content.height;
    const layout = this.host.minimum().baseLayout();
    const cache = full ? this.fullEndpointCache : this.quickEndpointCache;
    return cache.sample(1, full ? 1 : 0, layout.fullPanelWidth,
      this.basePanelHeight(), layout.dockBottomGap, this.baseQuickHeight(), 0, layout.contentBudget).content.height;
  }

  directSheetContentEndpointHeight(): number {
    return this.directSheetLayoutFrame().content.height;
  }

  dockLeft(): number {
    const layout = this.host.minimum().layout();
    if (this.host.facts().geometry.directSheet && this.host.paint().visualDirectSheet && layout.isExpanded()) {
      return Math.max(0, layout.viewportWidth - layout.fullPanelWidth - Math.max(12, readerVisualSafeRight(readerWindowMetrics())));
    }
    return readerControlDockLeft(layout.viewportWidth, layout.fullPanelWidth, layout.fullPanelLeftGap,
      layout.fullPanelRightGap, this.host.paint().dockAlignment);
  }

  dockTop(): number {
    const bottom = this.host.facts().geometry.directSheet && this.host.paint().visualDirectSheet ?
      this.directSheetBottom() : this.host.minimum().layout().dockBottomGap;
    return this.host.minimum().layout().viewportHeight - bottom - this.controlPanelHeight();
  }

  presentedDockTop(): number {
    return this.dockTop() + this.host.editingOffset();
  }

  basePresentedDockTop(): number {
    return this.baseDockTop() + (this.directSheetVisible() ? 0 : this.host.editingOffset());
  }

  directSheetPresentedTop(): number {
    return this.directSheetTop() + (this.directSheetVisible() ? this.host.editingOffset() : 0);
  }

  contentEditingHeight(): number {
    const frame = this.frame();
    const host = new ReaderRectVp(this.host.rootScreenX() + this.dockLeft() + frame.content.x,
      this.host.rootScreenY() + this.presentedDockTop() + frame.dock.translateY + frame.content.y,
      frame.content.width, frame.content.height);
    return readerKeyboardViewport(readerWindowMetrics(), host).rect.height;
  }

  baseContentEditingHeight(): number {
    const frame = this.baseLayoutFrame();
    const host = new ReaderRectVp(this.host.rootScreenX() + this.baseDockLeft() + frame.content.x,
      this.host.rootScreenY() + this.basePresentedDockTop() + this.host.paint().dockTranslateY + frame.content.y,
      frame.content.width, frame.content.height);
    return readerKeyboardViewport(readerWindowMetrics(), host).rect.height;
  }

  directSheetContentEditingHeight(): number {
    const frame = this.directSheetLayoutFrame();
    const host = new ReaderRectVp(this.host.rootScreenX() + this.directSheetLeft() + frame.content.x,
      this.host.rootScreenY() + this.directSheetPresentedTop() + frame.content.y,
      frame.content.width, frame.content.height);
    return readerKeyboardViewport(readerWindowMetrics(), host).rect.height;
  }

  editingRevealRegion(task: ReaderRectVp): ReaderRectVp {
    const direct = this.directSheetVisible();
    const frame = direct ? this.directSheetLayoutFrame() : this.baseLayoutFrame();
    const left = direct ? this.directSheetLeft() : this.baseDockLeft();
    const top = direct ? this.directSheetPresentedTop() : this.basePresentedDockTop();
    const translateY = direct ? this.host.paint().directSheetTranslateY + this.host.paint().dockTranslateY : frame.dock.translateY;
    const layout = direct ? this.host.minimum().directSheetLayout() : this.host.minimum().baseLayout();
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
    const layout = direct ? this.host.minimum().directSheetLayout() : this.host.minimum().baseLayout();
    const dockTop = direct ? this.directSheetTop() : this.baseDockTop();
    const limit = Math.max(0, this.host.rootScreenY() + dockTop + frame.shell.y -
      readerKeyboardViewport(readerWindowMetrics(), new ReaderRectVp(this.host.rootScreenX(), this.host.rootScreenY(),
        layout.viewportWidth, layout.viewportHeight)).rect.top);
    return Math.min(0, Math.max(-limit, this.host.editingOffset() - delta));
  }
}
