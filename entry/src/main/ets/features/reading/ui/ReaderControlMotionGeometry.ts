import type { ReaderControlVisualFrame } from './ReaderControlSessionState.ts';
import type { ReaderControlMeasuredAxis } from './ReaderControlGestureDriver.ts';
import type { ReaderControlContentBudget } from './ReaderLayoutGeometryTypes.ts';
import {
  readerControlActor, readerControlUnit,
  type ReaderControlActorFrame,
} from './ReaderControlActorGeometry.ts';
import { sampleReaderControlReplaceHeader } from './ReaderControlDirectoryGeometry.ts';

/** Restored Directory 1689:1616 + MR1 1247:28/1247:489 + M-01/M-02/L-01.
 * Spatial samples deliberately contain no easing, timers or route decisions.
 * The raw Figma snapshot is kept separately; user overrides are identified here.
 */
export const READER_CONTROL_MR1_DOCK_TRANSLATE_Y = 18;
export const READER_CONTROL_MR1_TOP_BAR_TRANSLATE_Y = -8;

/** MR1 composition leaves. These numbers coordinate more than one actor, so
 * the motion geometry owns them instead of each builder. Values are authored
 * Figma leaves; only measured bounds and progress enter at call time. */
export const READER_CONTROL_MOTION_QUICK_CONTENT_VERTICAL_RESERVE = 140;
export const READER_CONTROL_MOTION_FULL_CONTENT_VERTICAL_RESERVE = 70;
export const READER_CONTROL_MOTION_CONTENT_INSET_MAX = 13;
export const READER_CONTROL_MOTION_QUICK_CONTENT_HORIZONTAL_RESERVE = 48;
export const READER_CONTROL_MOTION_HEADER_TOP = 19;
export const READER_CONTROL_MOTION_HEADER_HEIGHT = 30;
export const READER_CONTROL_MOTION_CONTENT_SURFACE_TOP = 57;
export const READER_CONTROL_MOTION_CONTENT_TOP_QUICK = 29;
export const READER_CONTROL_MOTION_CONTENT_TOP_FULL_DELTA = 28;
export const READER_CONTROL_MOTION_NAVIGATION_LEFT = 13;
export const READER_CONTROL_MOTION_NAVIGATION_BOTTOM = 77;
export const READER_CONTROL_MOTION_NAVIGATION_TRANSLATE_Y = 20;
export const READER_CONTROL_MOTION_NAVIGATION_HORIZONTAL_INSET = 26;
export const READER_CONTROL_MOTION_NAVIGATION_HEIGHT = 64;
export const READER_CONTROL_MOTION_GRABBER_WIDTH = 42;
export const READER_CONTROL_MOTION_GRABBER_TOP = 9;
export const READER_CONTROL_MOTION_GRABBER_HEIGHT = 4;

export interface ReaderControlMotionBounds {
  width: number;
  fullHeight: number;
  quickHeight: number;
  bottomGap: number;
  contentBudget?: ReaderControlContentBudget;
}

export interface ReaderControlMotionActor {
  x: number;
  y: number;
  width: number;
  height: number;
  opacity: number;
}

/** Relative transforms only: the host owns each actor's measured layout box. */
export interface ReaderControlVisibilityActor {
  translateY: number;
  opacity: number;
}

export interface ReaderControlWholeVisibilityFrame {
  topBar: ReaderControlVisibilityActor;
  dock: ReaderControlVisibilityActor;
}

export interface ReaderControlMotionFrame {
  progress: number;
  visibility: number;
  topBar: ReaderControlVisibilityActor;
  dock: ReaderControlVisibilityActor;
  shell: ReaderControlMotionActor;
  grabber: ReaderControlMotionActor;
  header: ReaderControlMotionActor;
  contentSurface: ReaderControlMotionActor;
  content: ReaderControlMotionActor;
  brightness: ReaderControlMotionActor;
  navigation: ReaderControlMotionActor;
}

function positive(value: number, fallback: number): number {
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

/** These five source groups use a fixed Full surface behind a transparent
 * morphing viewport. Search/AutoPage/Replace have different source shells. */
export function readerControlHasFullContentSurface(module: string | undefined): boolean {
  return module === 'directory' || module === 'tts' || module === 'appearance' || module === 'settings';
}

/** Search/AutoPage/Replace already own their bordered viewport in both forms.
 * TTS paints its own Quick backdrop, while Home owns its individual cards. */
export function readerControlHasQuickContentSurface(module: string | undefined): boolean {
  return module === 'directory' || module === 'appearance' || module === 'settings';
}

export function readerControlMotionBounds(width: number, fullHeight: number,
  bottomGap: number, quickHeight: number = 330, contentBudget?: ReaderControlContentBudget): ReaderControlMotionBounds {
  const height = Number.isFinite(fullHeight) ? Math.max(0, fullHeight) : 736;
  return {
    width: Number.isFinite(width) ? Math.max(0, width) : 364, fullHeight: height,
    quickHeight: Math.min(height, positive(quickHeight, 330)),
    bottomGap: Number.isFinite(bottomGap) ? Math.max(0, bottomGap) : 0,
    contentBudget: contentBudget,
  };
}

export function readerControlMotionAxis(bounds: ReaderControlMotionBounds,
  screenTop: number): ReaderControlMeasuredAxis {
  const quickY = screenTop + bounds.fullHeight - bounds.quickHeight + 9;
  return {
    quickGrabberScreenY: quickY,
    fullGrabberScreenY: screenTop + 9,
    // This legacy field names the QUICK hidden pose, not a shared off-screen
    // endpoint. Full/captured compositions retain their own visible origin.
    hiddenGrabberScreenY: quickY + READER_CONTROL_MR1_DOCK_TRANSLATE_Y,
  };
}

/** MR1's two actors share visibility; neither owns a separate clock. The raw
 * loop is a review replay. The session owns one-shot open/close and interruption.
 * Source: SHOW_HIDE_MOTION_RAW.json, 1247:37/80 and 1247:496/523.
 */
export function sampleReaderControlWholeVisibility(
  visibilityProgress: number): ReaderControlWholeVisibilityFrame {
  const visibility = readerControlUnit(visibilityProgress);
  const hidden = 1 - visibility;
  return {
    topBar: { translateY: READER_CONTROL_MR1_TOP_BAR_TRANSLATE_Y * hidden, opacity: visibility },
    dock: { translateY: READER_CONTROL_MR1_DOCK_TRANSLATE_Y * hidden, opacity: visibility },
  };
}

/** Production group composition. Actor geometry/opacity depends ONLY on p;
 * frame.visibility remains the real v, while dock/topBar own its ONE composite
 * transform/opacity. Apply dock to a single parent of all dock actors. Never
 * divide actor opacity by v (v=0 remains a valid retained composition).
 */
export function sampleReaderControlMotionComposition(frame: ReaderControlVisualFrame,
  bounds: ReaderControlMotionBounds): ReaderControlMotionFrame {
  const p = readerControlUnit(frame.expansionProgress);
  const visibility = readerControlUnit(frame.visibilityProgress);
  const whole = sampleReaderControlWholeVisibility(visibility);
  const height = bounds.quickHeight + (bounds.fullHeight - bounds.quickHeight) * p;
  // L-01 freezes expansion during dismissal. MR1's displacement/opacity lives
  // on the parent dock actor, not on these individually composited children.
  const shellY = bounds.fullHeight - height;
  const quickContentHeight = bounds.contentBudget?.quickContentHeightVp ?? Math.min(READER_CONTROL_HOME_TOP_ROW_HEIGHT,
    Math.max(0, bounds.quickHeight - READER_CONTROL_MOTION_QUICK_CONTENT_VERTICAL_RESERVE));
  const fullContentHeight = bounds.contentBudget?.fullContentHeightVp ??
    Math.max(0, bounds.fullHeight - READER_CONTROL_MOTION_FULL_CONTENT_VERTICAL_RESERVE);
  const headerHeight = bounds.contentBudget?.headerHeightVp ?? READER_CONTROL_MOTION_HEADER_HEIGHT;
  const contentTopFull = bounds.contentBudget === undefined ? READER_CONTROL_MOTION_CONTENT_SURFACE_TOP :
    READER_CONTROL_MOTION_HEADER_TOP + headerHeight + 8;
  const navigationHeight = bounds.contentBudget?.navigationHeightVp ?? READER_CONTROL_MOTION_NAVIGATION_HEIGHT;
  const navigationBottom = bounds.contentBudget === undefined ? READER_CONTROL_MOTION_NAVIGATION_BOTTOM :
    navigationHeight + 13;
  const inset = Math.min(READER_CONTROL_MOTION_CONTENT_INSET_MAX, bounds.width / 4);
  const fullContentWidth = Math.max(0, bounds.width - inset * 2);
  const quickContentWidth = Math.max(0, fullContentWidth - READER_CONTROL_MOTION_QUICK_CONTENT_HORIZONTAL_RESERVE);
  const brightnessWidth = READER_CONTROL_BRIGHTNESS_RAIL_WIDTH;
  const brightnessRight = READER_CONTROL_CONTENT_PADDING_RIGHT;
  const brightnessHeight = bounds.contentBudget === undefined ? Math.min(READER_CONTROL_HOME_TOP_ROW_HEIGHT,
    Math.max(0, bounds.quickHeight - navigationBottom - READER_CONTROL_MOTION_CONTENT_TOP_QUICK)) :
    bounds.contentBudget.brightnessContentHeightVp ?? quickContentHeight;
  return {
    progress: p, visibility: visibility,
    topBar: whole.topBar, dock: whole.dock,
    shell: readerControlActor(0, shellY, bounds.width, height, 1),
    grabber: readerControlActor((bounds.width - READER_CONTROL_MOTION_GRABBER_WIDTH) / 2,
      shellY + READER_CONTROL_MOTION_GRABBER_TOP, READER_CONTROL_MOTION_GRABBER_WIDTH,
      READER_CONTROL_MOTION_GRABBER_HEIGHT, 1),
    header: readerControlActor(inset, shellY + READER_CONTROL_MOTION_HEADER_TOP, fullContentWidth,
      headerHeight, p),
    // AddedActor/FullContentSurface is a sibling, not a viewport decoration.
    // Only its opacity changes; parent root movement supplies its translation.
    contentSurface: readerControlActor(inset, shellY + contentTopFull,
      fullContentWidth, fullContentHeight, p),
    content: readerControlActor(inset, shellY + READER_CONTROL_MOTION_CONTENT_TOP_QUICK +
      (contentTopFull - READER_CONTROL_MOTION_CONTENT_TOP_QUICK) * p,
      quickContentWidth + (fullContentWidth - quickContentWidth) * p,
      quickContentHeight + (fullContentHeight - quickContentHeight) * p, 1),
    // The rail follows the Quick top and translates past the right edge. A
    // short window may only give it the space before the navigation row.
    brightness: readerControlActor(bounds.width - brightnessRight - brightnessWidth +
      (brightnessWidth + brightnessRight) * p, shellY + READER_CONTROL_MOTION_CONTENT_TOP_QUICK,
      brightnessWidth, brightnessHeight, brightnessHeight > 0 ? 1 - p : 0),
    // Original navigation displacement 0 -> 20, on the common spatial axis.
    navigation: readerControlActor(READER_CONTROL_MOTION_NAVIGATION_LEFT,
      shellY + height - navigationBottom +
        READER_CONTROL_MOTION_NAVIGATION_TRANSLATE_Y * p,
      Math.max(0, bounds.width - READER_CONTROL_MOTION_NAVIGATION_HORIZONTAL_INSET),
      navigationHeight, navigationHeight > 0 ? 1 - p : 0),
  };
}

function flattenedActor(value: ReaderControlMotionActor,
  dock: ReaderControlVisibilityActor): ReaderControlMotionActor {
  return readerControlActor(value.x, value.y + dock.translateY, value.width, value.height, value.opacity * dock.opacity);
}

/** Compatibility/diagnostic flattened sample. Its numbers describe each actor's
 * final transform, NOT a license to fade overlapping siblings independently.
 * Production Stage uses sampleReaderControlMotionComposition and one dock group.
 */
export function sampleReaderControlMotion(frame: ReaderControlVisualFrame,
  bounds: ReaderControlMotionBounds): ReaderControlMotionFrame {
  const sampled = sampleReaderControlMotionComposition(frame, bounds);
  sampled.shell = flattenedActor(sampled.shell, sampled.dock);
  sampled.grabber = flattenedActor(sampled.grabber, sampled.dock);
  sampled.header = flattenedActor(sampled.header, sampled.dock);
  sampled.contentSurface = flattenedActor(sampled.contentSurface, sampled.dock);
  sampled.content = flattenedActor(sampled.content, sampled.dock);
  sampled.brightness = flattenedActor(sampled.brightness, sampled.dock);
  sampled.navigation = flattenedActor(sampled.navigation, sampled.dock);
  return sampled;
}

/** One immutable spatial sample per distinct input. Build helpers share it;
 * changing any measured dimension or live progress invalidates the cache. */
export class ReaderControlMotionFrameCache {
  private frame: ReaderControlMotionFrame | undefined = undefined;
  private visibility: number = -1;
  private progress: number = -1;
  private width: number = -1;
  private height: number = -1;
  private quickHeight: number = -1;
  private gap: number = -1;
  private offset: number = 0;
  private budget: ReaderControlContentBudget | undefined = undefined;
  private island: 'legacy' | 'home' | 'module' = 'legacy';
  private reduced: boolean = false;

  sample(visibility: number, progress: number, width: number, height: number,
    gap: number, quickHeight: number, offset: number = 0,
    contentBudget?: ReaderControlContentBudget, island: 'legacy' | 'home' | 'module' = 'legacy',
    reduced: boolean = false): ReaderControlMotionFrame {
    if (this.frame !== undefined && this.visibility === visibility && this.progress === progress &&
      this.width === width && this.height === height && this.gap === gap &&
      this.quickHeight === quickHeight && this.offset === offset && this.budget === contentBudget &&
      this.island === island && this.reduced === reduced) return this.frame;
    const frame = sampleReaderControlMotionComposition({ visibilityProgress: visibility,
      expansionProgress: island === 'legacy' ? progress : 0 },
      readerControlMotionBounds(width, height, gap, island === 'legacy' ? quickHeight : height, contentBudget));
    if (island === 'module') {
      const top = frame.shell.y + 26;
      frame.header.opacity = 0;
      frame.content = readerControlActor(frame.header.x, top, frame.header.width, Math.max(0, frame.navigation.y - top - 13), 1);
      frame.contentSurface.opacity = 0;
      frame.brightness.opacity = 0;
    } else if (island === 'home') {
      const top = frame.shell.y + 26;
      const available = Math.max(0, frame.navigation.y - top - 13);
      const homeHeight = available >= 194 ? available : Math.min(Math.max(frame.content.height, 194), available);
      frame.content = readerControlActor(frame.content.x, top, frame.content.width, homeHeight, frame.content.opacity);
      frame.brightness = readerControlActor(frame.brightness.x, top, frame.brightness.width, homeHeight, frame.brightness.opacity);
    }
    if (reduced) {
      frame.topBar.translateY = 0;
      frame.dock.translateY = 0;
    } else {
      frame.shell.y += offset; frame.grabber.y += offset; frame.header.y += offset;
      frame.contentSurface.y += offset; frame.content.y += offset;
      frame.brightness.y += offset; frame.navigation.y += offset;
    }
    this.visibility = visibility; this.progress = progress; this.width = width;
    this.height = height; this.gap = gap; this.quickHeight = quickHeight; this.offset = offset;
    this.budget = contentBudget; this.island = island; this.reduced = reduced;
    this.frame = frame;
    return frame;
  }
}

export type ReaderControlHeaderRole = 'plainUi' | 'plainInter' | 'ttsMake' | 'replace' | 'none';

export interface ReaderControlHeaderTextMetrics {
  titleWidthVp: number;
  titleHeightVp: number;
  actionLabelWidthVp: number;
  actionLabelHeightVp: number;
}

export interface ReaderControlHeaderPaintProfile extends ReaderControlHeaderTextMetrics {
  role: ReaderControlHeaderRole;
  actionPaintWidthVp: number;
  actionPaintHeightVp: number;
  heightVp: number;
}

export interface ReaderControlHeaderLayout {
  frame: ReaderControlActorFrame;
  icon: ReaderControlActorFrame;
  title: ReaderControlActorFrame;
  actionPaint: ReaderControlActorFrame;
  actionTarget: ReaderControlActorFrame;
  actionLabel: ReaderControlActorFrame;
  chevron: ReaderControlActorFrame;
}

export function readerControlHeaderRole(module: string | undefined): ReaderControlHeaderRole {
  if (module === 'home' || module === undefined) return 'none';
  if (module === 'search' || module === 'autoPage') return 'plainInter';
  if (module === 'tts') return 'ttsMake';
  return module === 'replace' ? 'replace' : 'plainUi';
}

export function readerControlHeaderTitle(module: string | undefined, directoryTab?: string): string {
  if (module === 'directory') return directoryTab === 'bookmarks' ? '书签' : '目录';
  if (module === 'appearance') return '界面';
  if (module === 'tts') return '朗读';
  if (module === 'settings') return '设置';
  if (module === 'search') return '内容搜索';
  if (module === 'autoPage') return '自动翻页';
  return module === 'replace' ? '替换规则管理' : '';
}

export function readerControlHeaderActionLabel(module: string | undefined): string {
  return module === 'replace' ? '完成' : '收起';
}

function extent(value: number, fallback: number): number {
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

/** Paint recipes come from the frozen30-high headers and the MakeV17 TTS
 * successor. Touch height is deliberately absent from this paint budget. */
export function readerControlHeaderPaintProfile(module: string | undefined,
  text?: ReaderControlHeaderTextMetrics): ReaderControlHeaderPaintProfile {
  const role = readerControlHeaderRole(module);
  const inter = role === 'plainInter';
  const replacement = role === 'replace';
  const titleHeight = inter || replacement ? 17 : 20;
  const labelHeight = role === 'ttsMake' ? 10 : inter || replacement ? 12 : 14;
  const titleWidth = replacement ? 84 : inter ? 56 : 28;
  const measuredTitleHeight = Math.max(titleHeight, extent(text?.titleHeightVp ?? titleHeight, titleHeight));
  const actionLabelHeight = Math.max(labelHeight, extent(text?.actionLabelHeightVp ?? labelHeight, labelHeight));
  const actionLabelWidth = Math.max(20, extent(text?.actionLabelWidthVp ?? 20, 20));
  const actionHeight = Math.max(26, actionLabelHeight);
  return {
    role: role,
    titleWidthVp: extent(text?.titleWidthVp ?? titleWidth, titleWidth),
    titleHeightVp: measuredTitleHeight,
    actionLabelWidthVp: actionLabelWidth,
    actionLabelHeightVp: actionLabelHeight,
    actionPaintWidthVp: role === 'ttsMake' ? actionLabelWidth + 18 + 4 + 12 : Math.max(40, actionLabelWidth + 20),
    actionPaintHeightVp: actionHeight,
    heightVp: Math.max(30, measuredTitleHeight + (inter || replacement ? 13 : 10), actionHeight + 4),
  };
}

/** Header-local coordinate adapter, not another motion owner.
 * Search 1938:5075 and AutoPage 1938:7519 are under their fractional
 * UnifiedSheetSurface (14,20), unlike the other root-level FullHeaders.
 * Their source TY18→0 is independent of the common shell translation. The
 * Stage already owns opacity=p, so the child must not multiply p again.
 */
export function readerControlHeaderFrame(module: string | undefined, p: number,
  availableWidth: number, measuredHeight: number = 30): ReaderControlActorFrame {
  const width = Number.isFinite(availableWidth) ? Math.max(0, availableWidth) : 338;
  const height = Number.isFinite(measuredHeight) ? Math.max(30, measuredHeight) : 30;
  if (module !== 'search' && module !== 'autoPage') return readerControlActor(0, 0, width, height);
  const remaining = 1 - readerControlUnit(p);
  return readerControlActor(1 - .448 * remaining, 1 + 18.443 * remaining,
    Math.max(0, width - 2), height);
}

/** Header-stage-local paint and independently paid action target. The TTS
 * original auto action ends six beyond its338-wide header, within the dock. */
export function readerControlHeaderLayout(module: string | undefined, p: number,
  width: number, measured?: ReaderControlHeaderPaintProfile): ReaderControlHeaderLayout {
  const availableWidth = Number.isFinite(width) ? Math.max(0, width) : 0;
  const profile = readerControlHeaderPaintProfile(module,
    measured?.role === readerControlHeaderRole(module) ? measured : undefined);
  const frame = readerControlHeaderFrame(module, p, availableWidth, profile.heightVp);
  if (availableWidth === 0 || profile.role === 'none') {
    const empty = readerControlActor(0, 0, 0, 0, 0);
    return { frame: frame, icon: empty, title: empty, actionPaint: empty,
      actionTarget: empty, actionLabel: empty, chevron: empty };
  }
  const replacement = profile.role === 'replace';
  const replaced = sampleReaderControlReplaceHeader(p, availableWidth);
  const growth = Math.max(0, profile.heightVp - 30);
  const action = replacement ? readerControlActor(Math.max(0, availableWidth - 1 - profile.actionPaintWidthVp),
    replaced.action.y + growth * readerControlUnit(p) / 2,
    profile.actionPaintWidthVp, profile.actionPaintHeightVp, replaced.action.opacity) :
    readerControlActor(frame.x + frame.width + (profile.role === 'ttsMake' ? 6 : 0) - profile.actionPaintWidthVp,
      frame.y + (profile.heightVp - profile.actionPaintHeightVp) / 2,
      profile.actionPaintWidthVp, profile.actionPaintHeightVp);
  const titleX = replacement ? replaced.title.x : frame.x + 24;
  const titleWidth = replacement ? replaced.title.width +
    Math.max(0, profile.titleWidthVp - 84) * readerControlUnit(p) : profile.titleWidthVp;
  const title = readerControlActor(titleX,
    replacement ? replaced.title.y + growth * readerControlUnit(p) / 2 : frame.y + (profile.heightVp - profile.titleHeightVp) / 2,
    Math.min(titleWidth, Math.max(0, action.x - 10 - titleX)),
    replacement ? replaced.title.height + Math.max(0, profile.titleHeightVp - 17) : profile.titleHeightVp);
  const icon = replacement ? readerControlActor(replaced.icon.x,
    replaced.icon.y + growth * readerControlUnit(p) / 2, 16, 16, replaced.icon.opacity) :
    readerControlActor(frame.x, frame.y + (profile.heightVp - 16) / 2, 16, 16);
  const targetWidth = Math.max(44, action.width);
  const targetHeight = Math.max(44, action.height);
  const target = readerControlActor(action.x + (action.width - targetWidth) / 2,
    action.y + (action.height - targetHeight) / 2, targetWidth, targetHeight, action.opacity);
  const label = readerControlActor(action.x + (profile.role === 'ttsMake' ? 9 : (action.width - profile.actionLabelWidthVp) / 2),
    action.y + (action.height - profile.actionLabelHeightVp) / 2,
    profile.actionLabelWidthVp, profile.actionLabelHeightVp, action.opacity);
  const chevron = readerControlActor(label.x + label.width + 4, action.y + (action.height - 12) / 2,
    profile.role === 'ttsMake' ? 12 : 0, profile.role === 'ttsMake' ? 12 : 0, action.opacity);
  return { frame: frame, icon: icon, title: title, actionPaint: action,
    actionTarget: target, actionLabel: label, chevron: chevron };
}

/** Convert the sampled header-local target into its actual dock owner. Small
 * or invalid hosts expose their paid rectangle, never a ghost44 outside it. */
export function readerControlHeaderTargetFrame(target: ReaderControlActorFrame,
  header: ReaderControlActorFrame, dockWidth: number, dockHeight: number): ReaderControlActorFrame {
  if (![target.x, target.y, target.width, target.height, header.x, header.y, dockWidth, dockHeight]
    .every((value: number): boolean => Number.isFinite(value)) || dockWidth <= 0 || dockHeight <= 0) {
    return readerControlActor(0, 0, 0, 0, 0);
  }
  const left = Math.max(0, target.x + header.x);
  const top = Math.max(0, target.y + header.y);
  const right = Math.min(dockWidth, target.x + header.x + target.width);
  const bottom = Math.min(dockHeight, target.y + header.y + target.height);
  return readerControlActor(left, top, Math.max(0, right - left), Math.max(0, bottom - top), target.opacity);
}

/** Exact cap-minus-action difference. Every rectangle is dock-local, so the
 * actual cap owner cannot steal the upper band of the44-high action owner. */
export function readerControlHeaderGrabRegions(cap: ReaderControlActorFrame,
  action: ReaderControlActorFrame | undefined): ReaderControlActorFrame[] {
  if (![cap.x, cap.y, cap.width, cap.height].every((value: number): boolean => Number.isFinite(value)) ||
    cap.width <= 0 || cap.height <= 0) return [];
  if (action === undefined) return [cap];
  if (![action.x, action.y, action.width, action.height].every((value: number): boolean => Number.isFinite(value)) ||
    action.width <= 0 || action.height <= 0) return [cap];
  const left = Math.max(cap.x, action.x);
  const right = Math.min(cap.x + cap.width, action.x + action.width);
  const top = Math.max(cap.y, action.y);
  const bottom = Math.min(cap.y + cap.height, action.y + action.height);
  if (right <= left || bottom <= top) return [cap];
  return [readerControlActor(cap.x, cap.y, cap.width, top - cap.y),
    readerControlActor(cap.x, top, left - cap.x, bottom - top),
    readerControlActor(right, top, cap.x + cap.width - right, bottom - top),
    readerControlActor(cap.x, bottom, cap.width, cap.y + cap.height - bottom)]
    .filter((region: ReaderControlActorFrame): boolean => region.width > 0 && region.height > 0);
}

/** User-approved outline presentation, shared across all control modules.
 * Sample the existing morph progress: no timer, direction switch or remount.
 * Fade/soften content without erasing it; the shell keeps its original path.
 */
export interface ReaderControlMotionPresentation {
  quickClarity: number;
  fullClarity: number;
  contentOpacity: number;
  contentBlur: number;
}

function smooth(value: number): number {
  const t = readerControlUnit(value);
  return t * t * (3 - 2 * t);
}

export function sampleReaderControlMotionPresentation(progress: number, reduceMotion: boolean = false): ReaderControlMotionPresentation {
  const p = readerControlUnit(progress);
  const quickClarity = smooth(1 - p / 0.2);
  const fullClarity = smooth((p - 0.8) / 0.2);
  // Keep endpoint-only outline gates, but let the real content change through
  // the entire path. A flat 20%-80% paint envelope looks stationary mid-morph.
  const clarity = smooth(Math.abs(2 * p - 1));
  // User correction: fading must retain a visible impression of real content,
  // not create an empty panel throughout the middle of the morph.
  const contentOpacity = 0.35 + 0.65 * clarity;
  return { quickClarity, fullClarity, contentOpacity, contentBlur: reduceMotion ? 0 : 2 * (1 - clarity) };
}

/** Offscreen source outlines must not fly across the visible Full details.
 * Weight partial visibility continuously, then reveal missing outlines only
 * with their Quick destination. Keep source bounds/scroll anchor for reversal.
 * This affects paint only, never the authored actor bounds or business state.
 */
export function readerControlMotionOutlineOpacity(progress: number, fullTop: number,
  fullHeight: number, fullViewportHeight: number, fullScrollOffset: number): number {
  const height = Math.max(1, fullHeight);
  const top = fullTop - Math.max(0, fullScrollOffset);
  const visibleHeight = Math.max(0, Math.min(top + height, fullViewportHeight) - Math.max(0, top));
  const sourceVisibility = readerControlUnit(visibleHeight / height);
  const quickClarity = sampleReaderControlMotionPresentation(progress).quickClarity;
  return sourceVisibility + (1 - sourceVisibility) * quickClarity;
}

export interface ReaderControlMotionClipRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function readerControlMotionSourceFullyVisible(full: ReaderControlMotionClipRect,
  viewportHeight: number, scrollOffset: number): boolean {
  const offset = Math.max(0, scrollOffset);
  return full.y >= offset && full.y + full.height <= offset + viewportHeight;
}

interface ReaderControlMotionClipEntry<T> {
  progress: number; full: ReaderControlMotionClipRect; current: ReaderControlMotionClipRect;
  quick: ReaderControlMotionClipRect; height: number; offset: number; density: number; shape: T;
}
function sameClipRect(a: ReaderControlMotionClipRect, b: ReaderControlMotionClipRect): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}
function copyClipRect(rect: ReaderControlMotionClipRect): ReaderControlMotionClipRect {
  return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
}

/** Per mounted content, bounded by actor count; never cache every floating-point pose. */
export class ReaderControlMotionClipCache<T> {
  private entries: Map<string, ReaderControlMotionClipEntry<T>> = new Map();
  private rectangle: T | undefined = undefined;
  private makePath: (path: string) => T;
  private makeRectangle: () => T;
  constructor(makePath: (path: string) => T, makeRectangle: () => T) {
    this.makePath = makePath; this.makeRectangle = makeRectangle;
  }
  full(): T {
    if (this.rectangle === undefined) this.rectangle = this.makeRectangle();
    return this.rectangle;
  }
  sample(key: string, progress: number, full: ReaderControlMotionClipRect, current: ReaderControlMotionClipRect,
    quick: ReaderControlMotionClipRect, height: number, offset: number, density: number): T {
    if (readerControlMotionSourceFullyVisible(full, height, offset)) return this.full();
    const cached = this.entries.get(key);
    if (cached !== undefined && cached.progress === progress && cached.height === height && cached.offset === offset &&
      cached.density === density && sameClipRect(cached.full, full) && sameClipRect(cached.current, current) &&
      sameClipRect(cached.quick, quick)) return cached.shape;
    const shape = this.makePath(readerControlMotionClipPath(
      readerControlMotionClipRects(progress, full, current, quick, height, offset), density));
    if (!this.entries.has(key) && this.entries.size >= 32) this.entries.clear();
    this.entries.set(key, { progress, full: copyClipRect(full), current: copyClipRect(current), quick: copyClipRect(quick),
      height, offset, density, shape });
    return shape;
  }
}

interface ReaderControlMotionPathEntry<T> { inputs: number[]; path: string; shape: T; }
/** Cache custom unions/exclusions without changing their overflow or winding. */
export class ReaderControlMotionPathCache<T> {
  private entries: Map<string, ReaderControlMotionPathEntry<T>> = new Map();
  private makePath: (path: string) => T;
  constructor(makePath: (path: string) => T) { this.makePath = makePath; }
  sample(key: string, inputs: number[], buildPath: () => string): T {
    const cached = this.entries.get(key);
    if (cached !== undefined && cached.inputs.length === inputs.length &&
      inputs.every((value: number, index: number): boolean => value === cached.inputs[index])) return cached.shape;
    return this.store(key, inputs, buildPath());
  }
  fromPath(key: string, path: string): T { return this.store(key, [], path); }
  private store(key: string, inputs: number[], path: string): T {
    const cached = this.entries.get(key);
    const shape = cached !== undefined && cached.path === path ? cached.shape : this.makePath(path);
    if (!this.entries.has(key) && this.entries.size >= 32) this.entries.clear();
    this.entries.set(key, { inputs, path, shape });
    return shape;
  }
}

/** Bound a destination to its real list window; rows outside Quick are not
 * imaginary destinations and must not paint while passing through the window. */
export function readerControlMotionVisibleRect(rect: ReaderControlMotionClipRect,
  viewportHeight: number): ReaderControlMotionClipRect {
  const top = Math.max(0, rect.y);
  return { x: rect.x, y: top, width: rect.width,
    height: Math.max(0, Math.min(viewportHeight, rect.y + rect.height) - top) };
}

/** Paint only the source's visible slice and the part entering its Quick slot.
 * Both rectangles are actor-local. Their union clips contents AND outlines;
 * offscreen controls cannot sweep across unrelated Full settings. Geometry,
 * scroll anchor and one progress remain untouched, including on reversal. */
export function readerControlMotionClipRects(progress: number, full: ReaderControlMotionClipRect,
  current: ReaderControlMotionClipRect, quick: ReaderControlMotionClipRect,
  viewportHeight: number, scrollOffset: number): ReaderControlMotionClipRect[] {
  const p = readerControlUnit(progress);
  const offset = Math.max(0, scrollOffset);
  const sourceStart = readerControlUnit((offset - full.y) / Math.max(1, full.height));
  const sourceEnd = readerControlUnit((offset + viewportHeight - full.y) / Math.max(1, full.height));
  const source: ReaderControlMotionClipRect = { x: 0, y: sourceStart * current.height,
    width: current.width, height: Math.max(0, sourceEnd - sourceStart) * current.height };
  const currentTop = current.y - offset * p;
  const left = Math.max(0, quick.x - current.x);
  const top = Math.max(0, quick.y - currentTop);
  const right = Math.min(current.width, quick.x + quick.width - current.x);
  const bottom = Math.min(current.height, quick.y + quick.height - currentTop);
  const destination: ReaderControlMotionClipRect = { x: left, y: top,
    width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
  return [source, destination];
}

export function readerControlMotionClipPath(rects: ReaderControlMotionClipRect[], pixelsPerVp: number = 1): string {
  let path = '';
  for (const rect of rects) {
    if (rect.width <= 0 || rect.height <= 0) continue;
    path += `M${rect.x * pixelsPerVp} ${rect.y * pixelsPerVp}h${rect.width * pixelsPerVp}` +
      `v${rect.height * pixelsPerVp}h${-rect.width * pixelsPerVp}Z `;
  }
  return path.length > 0 ? path : 'M0 0Z';
}

/**
 * Reader control composition metrics.
 *
 * Values live here only when the control owner coordinates more than one
 * child or when Phone/Tablet variants select the value. Component-local leaf
 * geometry stays beside its component; equal numbers alone never imply shared
 * ownership.
 */
export const READER_CONTROL_REGULAR_DOCK_HEIGHT = 330;
export const READER_CONTROL_TOP_BAR_HEIGHT = 54;
export const READER_CONTROL_CONTENT_SLOT_HEIGHT = 196;
export const READER_CONTROL_HOME_TOP_ROW_HEIGHT = 198;
export const READER_CONTROL_TOP_COMPONENT_GAP = 14;
export const READER_CONTROL_CONTENT_PADDING_LEFT = 12.44;
export const READER_CONTROL_CONTENT_PADDING_RIGHT = 13.56;

// Home owns the equality: quick-control column height = brightness rail height.
export const READER_CONTROL_BRIGHTNESS_RAIL_WIDTH = 38;
export const READER_CONTROL_BRIGHTNESS_RAIL_HEIGHT = READER_CONTROL_HOME_TOP_ROW_HEIGHT;
export const READER_CONTROL_BRIGHTNESS_ICON_SIZE = 20;
// Both endpoint centers align with the rail cap centers.
export const READER_CONTROL_BRIGHTNESS_ICON_TOP =
  (READER_CONTROL_BRIGHTNESS_RAIL_WIDTH - READER_CONTROL_BRIGHTNESS_ICON_SIZE) / 2;
export const READER_CONTROL_BRIGHTNESS_TRACK_WIDTH = 8;
export const READER_CONTROL_BRIGHTNESS_TRACK_HIT_WIDTH = 44;
export const READER_CONTROL_BRIGHTNESS_AUTO_HIT_WIDTH = 44;
export const READER_CONTROL_BRIGHTNESS_AUTO_HIT_HEIGHT = 44;
export const READER_CONTROL_BRIGHTNESS_CONTROL_GAP = 12;
export const READER_CONTROL_BRIGHTNESS_AUTO_PILL_SIZE = 20;
export const READER_CONTROL_BRIGHTNESS_MIN_TRACK_HEIGHT = 44;
export const READER_CONTROL_BRIGHTNESS_TRACK_HEIGHT = READER_CONTROL_BRIGHTNESS_RAIL_HEIGHT -
  READER_CONTROL_BRIGHTNESS_RAIL_WIDTH - READER_CONTROL_BRIGHTNESS_ICON_SIZE / 2 -
  READER_CONTROL_BRIGHTNESS_AUTO_PILL_SIZE / 2 - 2 * READER_CONTROL_BRIGHTNESS_CONTROL_GAP;

export function readerControlBrightnessTrackHeight(railHeight: number,
  visualAutomaticHeight: number = READER_CONTROL_BRIGHTNESS_AUTO_PILL_SIZE): number {
  return Math.max(0, READER_CONTROL_BRIGHTNESS_TRACK_HEIGHT - (READER_CONTROL_BRIGHTNESS_RAIL_HEIGHT - railHeight) -
    Math.max(0, visualAutomaticHeight - READER_CONTROL_BRIGHTNESS_AUTO_PILL_SIZE) / 2);
}

/** Top margin for the automatic button so its 44vp hit box stays clear without adding extra visual gap. */
export function readerControlBrightnessAutoMarginTop(
  visualAutomaticHeight: number = READER_CONTROL_BRIGHTNESS_AUTO_PILL_SIZE,
  automaticHitHeight: number = Math.max(READER_CONTROL_BRIGHTNESS_AUTO_HIT_HEIGHT, visualAutomaticHeight),
): number {
  const visual = Math.max(READER_CONTROL_BRIGHTNESS_AUTO_PILL_SIZE, visualAutomaticHeight);
  const hitInset = Math.max(0, (automaticHitHeight - visual) / 2);
  return Math.max(0, READER_CONTROL_BRIGHTNESS_CONTROL_GAP - hitInset);
}

/** Minimum brightness rail height that preserves the 44vp track and cap-centered endpoints. */
export function readerControlBrightnessMinRailHeight(
  visualAutomaticHeight: number = READER_CONTROL_BRIGHTNESS_AUTO_PILL_SIZE,
): number {
  const visual = Math.max(READER_CONTROL_BRIGHTNESS_AUTO_PILL_SIZE, visualAutomaticHeight);
  return READER_CONTROL_BRIGHTNESS_RAIL_WIDTH + READER_CONTROL_BRIGHTNESS_ICON_SIZE / 2 +
    READER_CONTROL_BRIGHTNESS_AUTO_PILL_SIZE / 2 + 2 * READER_CONTROL_BRIGHTNESS_CONTROL_GAP +
    READER_CONTROL_BRIGHTNESS_MIN_TRACK_HEIGHT +
    Math.max(0, visual - READER_CONTROL_BRIGHTNESS_AUTO_PILL_SIZE) / 2;
}
export const READER_CONTROL_AUTO_PAGE_BRIGHTNESS_X = 312.44;
export const READER_CONTROL_AUTO_PAGE_BRIGHTNESS_Y = 28;

export const READER_CONTROL_HOME_SECTION_GAP = 10;
export const READER_CONTROL_HOME_SHORT_ACTION_HEIGHT = 44;
export const READER_CONTROL_HOME_QUICK_ACTION_HEIGHT = 76;
export const READER_CONTROL_HOME_CHAPTER_ROW_HEIGHT = 52.563;
export const READER_CONTROL_HOME_PROGRESS_ROW_HEIGHT = 30;
export const READER_CONTROL_HOME_CHAPTER_PROGRESS_HEIGHT = 108;

// Full TTS currently has its own Figma anchor. It is intentionally not tied to
// the regular dock's Phone bottom gap even though both currently equal 19vp.
export const READER_CONTROL_FULL_TTS_BOTTOM_GAP = 19;

export const READER_CONTROL_PROGRESS_MIN = 0;
export const READER_CONTROL_PROGRESS_MAX = 100;
export const READER_CONTROL_PROGRESS_STEP = 0.1;
export const READER_CONTROL_BRIGHTNESS_MIN = 1;
export const READER_CONTROL_BRIGHTNESS_MAX = 100;
export const READER_CONTROL_BRIGHTNESS_STEP = 0.1;

/** Phone/Tablet values whose variation is owned by the control composition. */
export class ReaderControlGeometry {
  sheetH: number;
  sheetRadiusBottom: number;
  moduleNavH: number;
  moduleNavBottomGap: number;
  moduleNavRadiusTop: number;

  constructor(tablet: boolean) {
    this.sheetH = READER_CONTROL_REGULAR_DOCK_HEIGHT;
    this.moduleNavH = 64;
    if (tablet) {
      this.sheetRadiusBottom = 0;
      this.moduleNavBottomGap = 0;
      this.moduleNavRadiusTop = 0;
    } else {
      this.sheetRadiusBottom = 24;
      this.moduleNavBottomGap = 14;
      this.moduleNavRadiusTop = 12;
    }
  }
}

/** Raw background-touch ownership. No UI APIs, clocks, or control mutations. */
export type ReaderControlBackdropTouchKind = 'down' | 'move' | 'up' | 'cancel';

export interface ReaderControlBackdropRect {
  x: number;
  y: number;
  width: number;
  height: number;
  /** Visual corner radius; omitted regions retain rectangular ownership. */
  borderRadius?: number;
}

export interface ReaderControlBackdropTouchEvent {
  kind: ReaderControlBackdropTouchKind;
  pointerId: number;
  windowX: number;
  windowY: number;
  timeMs: number;
}

export interface ReaderControlBackdropTouchContext {
  visible: boolean;
  geometryReady: boolean;
  heldPointerId: number;
  closeRevision: number;
  // Actual DOWN-time window-vp input regions: Dock, TopBar and any other
  // control-owned overlay. Include layout compensation in the supplied bounds.
  excludedRects: ReaderControlBackdropRect[];
  /** Platform path containment in window-vp coordinates, supplied by the Host. */
  containsRoundedRect?: (rect: ReaderControlBackdropRect, x: number, y: number) => boolean;
  // Optional explicit command/lifecycle invalidation. Do NOT pass session.epoch:
  // an automatic continuation can advance that epoch within the same opening.
  invalidationRevision?: number;
}

export interface ReaderControlBackdropTouchConfig {
  tapMaxDurationMs: number;
  touchSlopVp: number;
}

export interface ReaderControlBackdropTouchState {
  pointerId: number;
  eligible: boolean;
  downX: number;
  downY: number;
  downTimeMs: number;
  lastTimeMs: number;
  closeRevision: number;
  invalidationRevision: number;
}

export interface ReaderControlBackdropTouchResult {
  state: ReaderControlBackdropTouchState;
  shouldDismiss: boolean;
}

export function createReaderControlBackdropTouchState(): ReaderControlBackdropTouchState {
  return { pointerId: -1, eligible: false, downX: 0, downY: 0,
    downTimeMs: 0, lastTimeMs: 0, closeRevision: -1, invalidationRevision: 0 };
}

function copyState(state: ReaderControlBackdropTouchState): ReaderControlBackdropTouchState {
  return { pointerId: state.pointerId, eligible: state.eligible,
    downX: state.downX, downY: state.downY, downTimeMs: state.downTimeMs,
    lastTimeMs: state.lastTimeMs, closeRevision: state.closeRevision,
    invalidationRevision: state.invalidationRevision };
}

function revision(value: number | undefined): number {
  return value === undefined ? 0 : value;
}

function validRevision(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

function validSample(event: ReaderControlBackdropTouchEvent): boolean {
  return Number.isSafeInteger(event.pointerId) && event.pointerId >= 0 &&
    Number.isFinite(event.windowX) && Number.isFinite(event.windowY) &&
    Number.isFinite(event.timeMs) && event.timeMs >= 0;
}

function validConfig(config: ReaderControlBackdropTouchConfig): boolean {
  return Number.isFinite(config.tapMaxDurationMs) && config.tapMaxDurationMs >= 0 &&
    Number.isFinite(config.touchSlopVp) && config.touchSlopVp >= 0;
}

function mayOwnBackground(context: ReaderControlBackdropTouchContext): boolean {
  return context.visible && Number.isSafeInteger(context.heldPointerId) && context.heldPointerId < 0 &&
    validRevision(context.closeRevision) && validRevision(revision(context.invalidationRevision));
}

/** Unmeasured/invalid regions fail closed. Rounded outlines use platform containment. */
function outsideControls(event: ReaderControlBackdropTouchEvent,
  context: ReaderControlBackdropTouchContext): boolean {
  if (!context.geometryReady) return false;
  for (const rect of context.excludedRects) {
    if (!Number.isFinite(rect.x) || !Number.isFinite(rect.y) || !Number.isFinite(rect.width) ||
      !Number.isFinite(rect.height) || rect.width < 0 || rect.height < 0 ||
      !Number.isFinite(rect.x + rect.width) || !Number.isFinite(rect.y + rect.height) ||
      (rect.borderRadius !== undefined && (!Number.isFinite(rect.borderRadius) || rect.borderRadius < 0))) return false;
    if (event.windowX >= rect.x && event.windowX <= rect.x + rect.width &&
      event.windowY >= rect.y && event.windowY <= rect.y + rect.height) {
      if ((rect.borderRadius ?? 0) === 0 || context.containsRoundedRect === undefined) return false;
      try {
        if (context.containsRoundedRect(rect, event.windowX, event.windowY)) return false;
      } catch (_error) {
        // A native geometry failure must never dismiss a control-owned gesture.
        return false;
      }
    }
  }
  return true;
}

/**
 * Feed each changed pointer sample, using the same window-vp coordinate space
 * as excludedRects. A raw UP never acquires ownership by itself. Even a rejected
 * DOWN retains its pointer until UP/CANCEL so a second finger cannot replace it.
 *
 * The caller installs result.state BEFORE acting on shouldDismiss. This helper
 * neither stops another component's touch delivery nor calls preventDefault.
 */
export function reduceReaderControlBackdropTouch(state: ReaderControlBackdropTouchState,
  event: ReaderControlBackdropTouchEvent, context: ReaderControlBackdropTouchContext,
  config: ReaderControlBackdropTouchConfig): ReaderControlBackdropTouchResult {
  if (event.kind === 'cancel') {
    return { state: createReaderControlBackdropTouchState(), shouldDismiss: false };
  }
  if (event.kind === 'down') {
    if (state.pointerId >= 0 || !validSample(event)) return { state: state, shouldDismiss: false };
    const next = createReaderControlBackdropTouchState();
    next.pointerId = event.pointerId;
    next.downX = event.windowX;
    next.downY = event.windowY;
    next.downTimeMs = event.timeMs;
    next.lastTimeMs = event.timeMs;
    next.closeRevision = context.closeRevision;
    next.invalidationRevision = revision(context.invalidationRevision);
    next.eligible = validConfig(config) && mayOwnBackground(context) && outsideControls(event, context);
    return { state: next, shouldDismiss: false };
  }
  if (state.pointerId < 0 || state.pointerId !== event.pointerId) {
    return { state: state, shouldDismiss: false };
  }
  const next = copyState(state);
  const valid = validSample(event) && validConfig(config) && mayOwnBackground(context) &&
    context.closeRevision === state.closeRevision &&
    revision(context.invalidationRevision) === state.invalidationRevision &&
    event.timeMs >= state.lastTimeMs && event.timeMs - state.downTimeMs < config.tapMaxDurationMs &&
    Math.abs(event.windowX - state.downX) <= config.touchSlopVp &&
    Math.abs(event.windowY - state.downY) <= config.touchSlopVp;
  // Sticky invalidation: moving away then back is still a drag, not a new tap.
  next.eligible = state.eligible && valid;
  if (validSample(event) && event.timeMs >= state.lastTimeMs) next.lastTimeMs = event.timeMs;
  if (event.kind === 'up') {
    return { state: createReaderControlBackdropTouchState(), shouldDismiss: next.eligible };
  }
  return { state: next, shouldDismiss: false };
}
