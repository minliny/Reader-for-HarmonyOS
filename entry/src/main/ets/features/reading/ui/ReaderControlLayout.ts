import type { UIContext } from '@ohos.arkui.UIContext';
import type { MeasureOptions } from '@ohos.measure';
import { readerControlDockLeft, type ReaderControlAlignment } from '../../../common/reading/ReaderControlPlacement.ts';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors.ts';
import {
  consumeReaderControlKeyboardBack,
  hideReaderControlKeyboard,
  readerControlKeyboardVisible,
  type ReaderControlKeyboardHost,
} from '../../../ui/foundation/ReaderKeyboardBack.ts';
import { readerWindowMetrics } from '../../../ui/foundation/ReaderWindowEnvironment.ts';
import {
  ReaderRectVp,
  readerContentSafeHorizontal,
  readerContentSafeTop,
  readerInteractiveSafeBottom,
  readerVisualSafeBottom,
  readerVisualSafeRight,
  readerVisualSafeTop,
  type ReaderWindowMetricsSnapshot,
} from '../../../ui/foundation/ReaderWindowMetrics.ts';
import { readerWidthClassWithHint } from '../../../ui/foundation/ReaderWidthClass.ts';
import { readerControlStructureKey, readerKeyboardViewport } from '../../../ui/layout/ReaderKeyboardGeometry.ts';
import {
  readerControlHostVisible,
  type ReaderControlForm,
  type ReaderControlLocation,
  type ReaderControlPage,
  type ReaderControlSessionState,
  type ReaderControlTemporaryInputKind,
  type ReaderControlVisualFrame,
} from './ReaderControlState.ts';
import type { ReaderControlContentBudget, ReaderControlLayoutSnapshot } from './ReaderLayoutGeometry.ts';
import type { ReaderSessionMorphSourceKind } from './ReaderSessionMorphState.ts';

export const READER_CONTROL_MR1_DOCK_TRANSLATE_Y = 18;
export const READER_CONTROL_MR1_TOP_BAR_TRANSLATE_Y = -8;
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

export const READER_CONTROL_REGULAR_DOCK_HEIGHT = 330;
export const READER_CONTROL_TOP_BAR_HEIGHT = 54;
export const READER_CONTROL_CONTENT_SLOT_HEIGHT = 196;
export const READER_CONTROL_HOME_TOP_ROW_HEIGHT = 198;
export const READER_CONTROL_TOP_COMPONENT_GAP = 14;
export const READER_CONTROL_CONTENT_PADDING_LEFT = 12.44;
export const READER_CONTROL_CONTENT_PADDING_RIGHT = 13.56;

export const READER_CONTROL_BRIGHTNESS_RAIL_WIDTH = 38;
export const READER_CONTROL_BRIGHTNESS_RAIL_HEIGHT = READER_CONTROL_HOME_TOP_ROW_HEIGHT;
export const READER_CONTROL_BRIGHTNESS_ICON_SIZE = 20;
export const READER_CONTROL_BRIGHTNESS_ICON_TOP = 9;
export const READER_CONTROL_BRIGHTNESS_TRACK_WIDTH = 8;
export const READER_CONTROL_BRIGHTNESS_TRACK_HIT_WIDTH = 44;
export const READER_CONTROL_BRIGHTNESS_AUTO_HIT_WIDTH = READER_CONTROL_BRIGHTNESS_RAIL_WIDTH;
export const READER_CONTROL_BRIGHTNESS_AUTO_HIT_HEIGHT = READER_CONTROL_BRIGHTNESS_RAIL_WIDTH - 2;
export const READER_CONTROL_BRIGHTNESS_CONTROL_GAP = 12;
export const READER_CONTROL_BRIGHTNESS_AUTO_PILL_SIZE = 20;
export const READER_CONTROL_BRIGHTNESS_MIN_TRACK_HEIGHT = 44;
export const READER_CONTROL_BRIGHTNESS_TRACK_HEIGHT = READER_CONTROL_BRIGHTNESS_RAIL_HEIGHT -
  READER_CONTROL_BRIGHTNESS_RAIL_WIDTH - READER_CONTROL_BRIGHTNESS_ICON_SIZE / 2 -
  READER_CONTROL_BRIGHTNESS_AUTO_PILL_SIZE / 2 - 2 * READER_CONTROL_BRIGHTNESS_CONTROL_GAP;

export const READER_CONTROL_AUTO_PAGE_BRIGHTNESS_X = 312.44;
export const READER_CONTROL_AUTO_PAGE_BRIGHTNESS_Y = 28;
export const READER_CONTROL_HOME_SECTION_GAP = 10;
export const READER_CONTROL_HOME_SHORT_ACTION_HEIGHT = 44;
export const READER_CONTROL_HOME_QUICK_ACTION_HEIGHT = 76;
export const READER_CONTROL_HOME_CHAPTER_ROW_HEIGHT = 52.563;
export const READER_CONTROL_HOME_PROGRESS_ROW_HEIGHT = 30;
export const READER_CONTROL_HOME_CHAPTER_PROGRESS_HEIGHT = 108;
export const READER_CONTROL_FULL_TTS_BOTTOM_GAP = 19;

export const READER_CONTROL_PROGRESS_MIN = 0;
export const READER_CONTROL_PROGRESS_MAX = 100;
export const READER_CONTROL_PROGRESS_STEP = 0.1;
export const READER_CONTROL_BRIGHTNESS_MIN = 1;
export const READER_CONTROL_BRIGHTNESS_MAX = 100;
export const READER_CONTROL_BRIGHTNESS_STEP = 0.1;

export interface ReaderControlActorFrame {
  x: number;
  y: number;
  width: number;
  height: number;
  opacity: number;
}

export function readerControlUnit(progress: number): number {
  return Number.isFinite(progress) ? Math.max(0, Math.min(1, progress)) : 0;
}

export function readerControlLerp(from: number, to: number, progress: number): number {
  return from + (to - from) * readerControlUnit(progress);
}

export function readerControlActor(
  x: number,
  y: number,
  width: number,
  height: number,
  opacity: number = 1,
): ReaderControlActorFrame {
  return {
    x,
    y,
    width: Math.max(0, width),
    height: Math.max(0, height),
    opacity: readerControlUnit(opacity),
  };
}

export function sampleReaderControlActor(
  quick: ReaderControlActorFrame,
  full: ReaderControlActorFrame,
  progress: number,
): ReaderControlActorFrame {
  const p = readerControlUnit(progress);
  return readerControlActor(
    readerControlLerp(quick.x, full.x, p),
    readerControlLerp(quick.y, full.y, p),
    readerControlLerp(quick.width, full.width, p),
    readerControlLerp(quick.height, full.height, p),
    readerControlLerp(quick.opacity, full.opacity, p),
  );
}

export function readerControlBrightnessTrackHeight(
  railHeight: number,
  visualAutomaticHeight: number = READER_CONTROL_BRIGHTNESS_AUTO_PILL_SIZE,
): number {
  return Math.max(
    0,
    READER_CONTROL_BRIGHTNESS_TRACK_HEIGHT -
      (READER_CONTROL_BRIGHTNESS_RAIL_HEIGHT - railHeight) -
      Math.max(0, visualAutomaticHeight - READER_CONTROL_BRIGHTNESS_AUTO_PILL_SIZE) / 2,
  );
}

export function readerControlBrightnessAutoMarginTop(
  visualAutomaticHeight: number = READER_CONTROL_BRIGHTNESS_AUTO_PILL_SIZE,
  automaticHitHeight: number = Math.max(READER_CONTROL_BRIGHTNESS_AUTO_HIT_HEIGHT, visualAutomaticHeight),
): number {
  const visual = Math.max(READER_CONTROL_BRIGHTNESS_AUTO_PILL_SIZE, visualAutomaticHeight);
  const hitInset = Math.max(0, (automaticHitHeight - visual) / 2);
  return Math.max(0, READER_CONTROL_BRIGHTNESS_CONTROL_GAP - hitInset);
}

export function readerControlBrightnessMinRailHeight(
  visualAutomaticHeight: number = READER_CONTROL_BRIGHTNESS_AUTO_PILL_SIZE,
): number {
  const visual = Math.max(READER_CONTROL_BRIGHTNESS_AUTO_PILL_SIZE, visualAutomaticHeight);
  return READER_CONTROL_BRIGHTNESS_RAIL_WIDTH + READER_CONTROL_BRIGHTNESS_ICON_SIZE / 2 +
    READER_CONTROL_BRIGHTNESS_AUTO_PILL_SIZE / 2 + 2 * READER_CONTROL_BRIGHTNESS_CONTROL_GAP +
    READER_CONTROL_BRIGHTNESS_MIN_TRACK_HEIGHT +
    Math.max(0, visual - READER_CONTROL_BRIGHTNESS_AUTO_PILL_SIZE) / 2;
}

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

export function readerControlHasFullContentSurface(module: string | undefined): boolean {
  return module === 'directory' || module === 'tts' || module === 'appearance' || module === 'settings';
}

export function readerControlHasQuickContentSurface(module: string | undefined): boolean {
  return module === 'directory' || module === 'appearance' || module === 'settings';
}

export function readerControlMotionBounds(
  width: number,
  fullHeight: number,
  bottomGap: number,
  quickHeight: number = 330,
  contentBudget?: ReaderControlContentBudget,
): ReaderControlMotionBounds {
  const height = Number.isFinite(fullHeight) ? Math.max(0, fullHeight) : 736;
  return {
    width: Number.isFinite(width) ? Math.max(0, width) : 364,
    fullHeight: height,
    quickHeight: Math.min(height, positive(quickHeight, 330)),
    bottomGap: Number.isFinite(bottomGap) ? Math.max(0, bottomGap) : 0,
    contentBudget,
  };
}

export function readerControlMotionAxis(
  bounds: ReaderControlMotionBounds,
  screenTop: number,
): { quickGrabberScreenY: number; fullGrabberScreenY: number; hiddenGrabberScreenY: number } {
  const quickY = screenTop + bounds.fullHeight - bounds.quickHeight + 9;
  return {
    quickGrabberScreenY: quickY,
    fullGrabberScreenY: screenTop + 9,
    hiddenGrabberScreenY: quickY + READER_CONTROL_MR1_DOCK_TRANSLATE_Y,
  };
}

export function sampleReaderControlWholeVisibility(
  visibilityProgress: number,
): ReaderControlWholeVisibilityFrame {
  const visibility = readerControlUnit(visibilityProgress);
  const hidden = 1 - visibility;
  return {
    topBar: { translateY: READER_CONTROL_MR1_TOP_BAR_TRANSLATE_Y * hidden, opacity: visibility },
    dock: { translateY: READER_CONTROL_MR1_DOCK_TRANSLATE_Y * hidden, opacity: visibility },
  };
}

export function sampleReaderControlMotionComposition(
  frame: ReaderControlVisualFrame,
  bounds: ReaderControlMotionBounds,
): ReaderControlMotionFrame {
  const p = readerControlUnit(frame.expansionProgress);
  const visibility = readerControlUnit(frame.visibilityProgress);
  const whole = sampleReaderControlWholeVisibility(visibility);
  const height = bounds.quickHeight + (bounds.fullHeight - bounds.quickHeight) * p;
  const shellY = bounds.fullHeight - height;
  const quickContentHeight = bounds.contentBudget?.quickContentHeightVp ?? Math.min(
    READER_CONTROL_HOME_TOP_ROW_HEIGHT,
    Math.max(0, bounds.quickHeight - READER_CONTROL_MOTION_QUICK_CONTENT_VERTICAL_RESERVE),
  );
  const fullContentHeight = bounds.contentBudget?.fullContentHeightVp ??
    Math.max(0, bounds.fullHeight - READER_CONTROL_MOTION_FULL_CONTENT_VERTICAL_RESERVE);
  const headerHeight = bounds.contentBudget?.headerHeightVp ?? READER_CONTROL_MOTION_HEADER_HEIGHT;
  const contentTopFull = bounds.contentBudget === undefined
    ? READER_CONTROL_MOTION_CONTENT_SURFACE_TOP
    : READER_CONTROL_MOTION_HEADER_TOP + headerHeight + 8;
  const navigationHeight = bounds.contentBudget?.navigationHeightVp ?? READER_CONTROL_MOTION_NAVIGATION_HEIGHT;
  const navigationBottom = bounds.contentBudget === undefined
    ? READER_CONTROL_MOTION_NAVIGATION_BOTTOM
    : navigationHeight + 13;
  const inset = Math.min(READER_CONTROL_MOTION_CONTENT_INSET_MAX, bounds.width / 4);
  const fullContentWidth = Math.max(0, bounds.width - inset * 2);
  const quickContentWidth = Math.max(0, fullContentWidth - READER_CONTROL_MOTION_QUICK_CONTENT_HORIZONTAL_RESERVE);
  const brightnessWidth = READER_CONTROL_BRIGHTNESS_RAIL_WIDTH;
  const brightnessRight = READER_CONTROL_CONTENT_PADDING_RIGHT;
  const brightnessHeight = bounds.contentBudget === undefined
    ? Math.min(READER_CONTROL_HOME_TOP_ROW_HEIGHT, Math.max(0, bounds.quickHeight - navigationBottom - READER_CONTROL_MOTION_CONTENT_TOP_QUICK))
    : bounds.contentBudget.brightnessContentHeightVp ?? quickContentHeight;
  return {
    progress: p,
    visibility,
    topBar: whole.topBar,
    dock: whole.dock,
    shell: readerControlActor(0, shellY, bounds.width, height, 1),
    grabber: readerControlActor(
      (bounds.width - READER_CONTROL_MOTION_GRABBER_WIDTH) / 2,
      shellY + READER_CONTROL_MOTION_GRABBER_TOP,
      READER_CONTROL_MOTION_GRABBER_WIDTH,
      READER_CONTROL_MOTION_GRABBER_HEIGHT,
      1,
    ),
    header: readerControlActor(inset, shellY + READER_CONTROL_MOTION_HEADER_TOP, fullContentWidth, headerHeight, p),
    contentSurface: readerControlActor(inset, shellY + contentTopFull, fullContentWidth, fullContentHeight, p),
    content: readerControlActor(
      inset,
      shellY + READER_CONTROL_MOTION_CONTENT_TOP_QUICK + (contentTopFull - READER_CONTROL_MOTION_CONTENT_TOP_QUICK) * p,
      quickContentWidth + (fullContentWidth - quickContentWidth) * p,
      quickContentHeight + (fullContentHeight - quickContentHeight) * p,
      1,
    ),
    brightness: readerControlActor(
      bounds.width - brightnessRight - brightnessWidth + (brightnessWidth + brightnessRight) * p,
      shellY + READER_CONTROL_MOTION_CONTENT_TOP_QUICK,
      brightnessWidth,
      brightnessHeight,
      brightnessHeight > 0 ? 1 - p : 0,
    ),
    navigation: readerControlActor(
      READER_CONTROL_MOTION_NAVIGATION_LEFT,
      shellY + height - navigationBottom + READER_CONTROL_MOTION_NAVIGATION_TRANSLATE_Y * p,
      Math.max(0, bounds.width - READER_CONTROL_MOTION_NAVIGATION_HORIZONTAL_INSET),
      navigationHeight,
      navigationHeight > 0 ? 1 - p : 0,
    ),
  };
}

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

  sample(
    visibility: number,
    progress: number,
    width: number,
    height: number,
    gap: number,
    quickHeight: number,
    offset: number = 0,
    contentBudget?: ReaderControlContentBudget,
    island: 'legacy' | 'home' | 'module' = 'legacy',
    reduced: boolean = false,
  ): ReaderControlMotionFrame {
    if (
      this.frame !== undefined &&
      this.visibility === visibility &&
      this.progress === progress &&
      this.width === width &&
      this.height === height &&
      this.gap === gap &&
      this.quickHeight === quickHeight &&
      this.offset === offset &&
      this.budget === contentBudget &&
      this.island === island &&
      this.reduced === reduced
    ) {
      return this.frame;
    }
    const frame = sampleReaderControlMotionComposition(
      { visibilityProgress: visibility, expansionProgress: island === 'legacy' ? progress : 0 },
      readerControlMotionBounds(width, height, gap, island === 'legacy' ? quickHeight : height, contentBudget),
    );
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
      frame.shell.y += offset;
      frame.grabber.y += offset;
      frame.header.y += offset;
      frame.contentSurface.y += offset;
      frame.content.y += offset;
      frame.brightness.y += offset;
      frame.navigation.y += offset;
    }
    this.visibility = visibility;
    this.progress = progress;
    this.width = width;
    this.height = height;
    this.gap = gap;
    this.quickHeight = quickHeight;
    this.offset = offset;
    this.budget = contentBudget;
    this.island = island;
    this.reduced = reduced;
    this.frame = frame;
    return frame;
  }
}

export interface ReaderControlReplaceHeaderFrame {
  title: ReaderControlActorFrame;
  icon: ReaderControlActorFrame;
  action: ReaderControlActorFrame;
}

export function sampleReaderControlReplaceHeader(
  progress: number,
  headerWidth: number,
): ReaderControlReplaceHeaderFrame {
  const p = readerControlUnit(progress);
  const actionX = Math.max(0, headerWidth - 41);
  return {
    title: sampleReaderControlActor(readerControlActor(66.55, 29.55, 208, 14), readerControlActor(25, 7.5, 84, 17), p),
    icon: sampleReaderControlActor(readerControlActor(1, 22, 16, 16, 0), readerControlActor(1, 8, 16, 16), p),
    action: sampleReaderControlActor(readerControlActor(actionX, 17, 40, 26, 0), readerControlActor(actionX, 3, 40, 26), p),
  };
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

export function readerControlHeaderPaintProfile(
  module: string | undefined,
  text?: ReaderControlHeaderTextMetrics,
): ReaderControlHeaderPaintProfile {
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
    role,
    titleWidthVp: extent(text?.titleWidthVp ?? titleWidth, titleWidth),
    titleHeightVp: measuredTitleHeight,
    actionLabelWidthVp: actionLabelWidth,
    actionLabelHeightVp: actionLabelHeight,
    actionPaintWidthVp: role === 'ttsMake' ? actionLabelWidth + 18 + 4 + 12 : Math.max(40, actionLabelWidth + 20),
    actionPaintHeightVp: actionHeight,
    heightVp: Math.max(30, measuredTitleHeight + (inter || replacement ? 13 : 10), actionHeight + 4),
  };
}

export function readerControlHeaderFrame(
  module: string | undefined,
  p: number,
  availableWidth: number,
  measuredHeight: number = 30,
): ReaderControlActorFrame {
  const width = Number.isFinite(availableWidth) ? Math.max(0, availableWidth) : 338;
  const height = Number.isFinite(measuredHeight) ? Math.max(30, measuredHeight) : 30;
  if (module !== 'search' && module !== 'autoPage') return readerControlActor(0, 0, width, height);
  const remaining = 1 - readerControlUnit(p);
  return readerControlActor(1 - 0.448 * remaining, 1 + 18.443 * remaining, Math.max(0, width - 2), height);
}

export function readerControlHeaderLayout(
  module: string | undefined,
  p: number,
  width: number,
  measured?: ReaderControlHeaderPaintProfile,
): ReaderControlHeaderLayout {
  const availableWidth = Number.isFinite(width) ? Math.max(0, width) : 0;
  const profile = readerControlHeaderPaintProfile(module, measured?.role === readerControlHeaderRole(module) ? measured : undefined);
  const frame = readerControlHeaderFrame(module, p, availableWidth, profile.heightVp);
  if (availableWidth === 0 || profile.role === 'none') {
    const empty = readerControlActor(0, 0, 0, 0, 0);
    return { frame, icon: empty, title: empty, actionPaint: empty, actionTarget: empty, actionLabel: empty, chevron: empty };
  }
  const replacement = profile.role === 'replace';
  const replaced = sampleReaderControlReplaceHeader(p, availableWidth);
  const growth = Math.max(0, profile.heightVp - 30);
  const action = replacement
    ? readerControlActor(
        Math.max(0, availableWidth - 1 - profile.actionPaintWidthVp),
        replaced.action.y + (growth * readerControlUnit(p)) / 2,
        profile.actionPaintWidthVp,
        profile.actionPaintHeightVp,
        replaced.action.opacity,
      )
    : readerControlActor(
        frame.x + frame.width + (profile.role === 'ttsMake' ? 6 : 0) - profile.actionPaintWidthVp,
        frame.y + (profile.heightVp - profile.actionPaintHeightVp) / 2,
        profile.actionPaintWidthVp,
        profile.actionPaintHeightVp,
      );
  const titleX = replacement ? replaced.title.x : frame.x + 24;
  const titleWidth = replacement
    ? replaced.title.width + Math.max(0, profile.titleWidthVp - 84) * readerControlUnit(p)
    : profile.titleWidthVp;
  const title = readerControlActor(
    titleX,
    replacement ? replaced.title.y + (growth * readerControlUnit(p)) / 2 : frame.y + (profile.heightVp - profile.titleHeightVp) / 2,
    Math.min(titleWidth, Math.max(0, action.x - 10 - titleX)),
    replacement ? replaced.title.height + Math.max(0, profile.titleHeightVp - 17) : profile.titleHeightVp,
  );
  const icon = replacement
    ? readerControlActor(replaced.icon.x, replaced.icon.y + (growth * readerControlUnit(p)) / 2, 16, 16, replaced.icon.opacity)
    : readerControlActor(frame.x, frame.y + (profile.heightVp - 16) / 2, 16, 16);
  const targetWidth = Math.max(44, action.width);
  const targetHeight = Math.max(44, action.height);
  const target = readerControlActor(
    action.x + (action.width - targetWidth) / 2,
    action.y + (action.height - targetHeight) / 2,
    targetWidth,
    targetHeight,
    action.opacity,
  );
  const label = readerControlActor(
    action.x + (profile.role === 'ttsMake' ? 9 : (action.width - profile.actionLabelWidthVp) / 2),
    action.y + (action.height - profile.actionLabelHeightVp) / 2,
    profile.actionLabelWidthVp,
    profile.actionLabelHeightVp,
    action.opacity,
  );
  const chevron = readerControlActor(
    label.x + label.width + 4,
    action.y + (action.height - 12) / 2,
    profile.role === 'ttsMake' ? 12 : 0,
    profile.role === 'ttsMake' ? 12 : 0,
    action.opacity,
  );
  return { frame, icon, title, actionPaint: action, actionTarget: target, actionLabel: label, chevron };
}

export function readerControlHeaderTargetFrame(
  target: ReaderControlActorFrame,
  header: ReaderControlActorFrame,
  dockWidth: number,
  dockHeight: number,
): ReaderControlActorFrame {
  if (
    ![target.x, target.y, target.width, target.height, header.x, header.y, dockWidth, dockHeight]
      .every((value: number): boolean => Number.isFinite(value)) ||
    dockWidth <= 0 ||
    dockHeight <= 0
  ) {
    return readerControlActor(0, 0, 0, 0, 0);
  }
  const left = Math.max(0, target.x + header.x);
  const top = Math.max(0, target.y + header.y);
  const right = Math.min(dockWidth, target.x + header.x + target.width);
  const bottom = Math.min(dockHeight, target.y + header.y + target.height);
  return readerControlActor(left, top, Math.max(0, right - left), Math.max(0, bottom - top), target.opacity);
}

export type ReaderControlBackdropTouchKind = 'down' | 'move' | 'up' | 'cancel';

export interface ReaderControlBackdropRect {
  x: number;
  y: number;
  width: number;
  height: number;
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
  excludedRects: ReaderControlBackdropRect[];
  containsRoundedRect?: (rect: ReaderControlBackdropRect, x: number, y: number) => boolean;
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
  return {
    pointerId: -1,
    eligible: false,
    downX: 0,
    downY: 0,
    downTimeMs: 0,
    lastTimeMs: 0,
    closeRevision: -1,
    invalidationRevision: 0,
  };
}

function copyBackdropState(state: ReaderControlBackdropTouchState): ReaderControlBackdropTouchState {
  return {
    pointerId: state.pointerId,
    eligible: state.eligible,
    downX: state.downX,
    downY: state.downY,
    downTimeMs: state.downTimeMs,
    lastTimeMs: state.lastTimeMs,
    closeRevision: state.closeRevision,
    invalidationRevision: state.invalidationRevision,
  };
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
  const rev = context.invalidationRevision ?? 0;
  return context.visible && Number.isSafeInteger(context.heldPointerId) && context.heldPointerId < 0 &&
    Number.isSafeInteger(context.closeRevision) && context.closeRevision >= 0 &&
    Number.isSafeInteger(rev) && rev >= 0;
}

function containsRoundRectPure(rect: ReaderControlBackdropRect, x: number, y: number): boolean {
  const lx = x - rect.x;
  const ly = y - rect.y;
  if (lx < 0 || ly < 0 || lx > rect.width || ly > rect.height) return false;
  const r = Math.min(Math.max(0, rect.borderRadius ?? 0), rect.width / 2, rect.height / 2);
  if (r <= 0) return true;
  if (lx < r && ly < r) return (lx - r) * (lx - r) + (ly - r) * (ly - r) <= r * r;
  if (lx > rect.width - r && ly < r) return (lx - (rect.width - r)) * (lx - (rect.width - r)) + (ly - r) * (ly - r) <= r * r;
  if (lx < r && ly > rect.height - r) return (lx - r) * (lx - r) + (ly - (rect.height - r)) * (ly - (rect.height - r)) <= r * r;
  if (lx > rect.width - r && ly > rect.height - r) {
    return (lx - (rect.width - r)) * (lx - (rect.width - r)) + (ly - (rect.height - r)) * (ly - (rect.height - r)) <= r * r;
  }
  return true;
}

function outsideControls(
  event: ReaderControlBackdropTouchEvent,
  context: ReaderControlBackdropTouchContext,
): boolean {
  if (!context.geometryReady) return false;
  for (const rect of context.excludedRects) {
    if (
      !Number.isFinite(rect.x) || !Number.isFinite(rect.y) ||
      !Number.isFinite(rect.width) || !Number.isFinite(rect.height) ||
      rect.width < 0 || rect.height < 0 ||
      !Number.isFinite(rect.x + rect.width) || !Number.isFinite(rect.y + rect.height) ||
      (rect.borderRadius !== undefined && (!Number.isFinite(rect.borderRadius) || rect.borderRadius < 0))
    ) {
      return false;
    }
    if (event.windowX >= rect.x && event.windowX <= rect.x + rect.width &&
      event.windowY >= rect.y && event.windowY <= rect.y + rect.height) {
      if ((rect.borderRadius ?? 0) === 0 || context.containsRoundedRect === undefined) return false;
      try {
        if (context.containsRoundedRect(rect, event.windowX, event.windowY)) return false;
      } catch (_error) {
        // Keep backdrop dismissal fail-closed if rounded hit-testing throws.
        return false;
      }
    }
  }
  return true;
}

export function reduceReaderControlBackdropTouch(
  state: ReaderControlBackdropTouchState,
  event: ReaderControlBackdropTouchEvent,
  context: ReaderControlBackdropTouchContext,
  config: ReaderControlBackdropTouchConfig,
): ReaderControlBackdropTouchResult {
  if (event.kind === 'cancel') {
    return { state: createReaderControlBackdropTouchState(), shouldDismiss: false };
  }
  if (event.kind === 'down') {
    if (state.pointerId >= 0 || !validSample(event)) return { state, shouldDismiss: false };
    const next = createReaderControlBackdropTouchState();
    next.pointerId = event.pointerId;
    next.downX = event.windowX;
    next.downY = event.windowY;
    next.downTimeMs = event.timeMs;
    next.lastTimeMs = event.timeMs;
    next.closeRevision = context.closeRevision;
    next.invalidationRevision = context.invalidationRevision ?? 0;
    next.eligible = validConfig(config) && mayOwnBackground(context) && outsideControls(event, context);
    return { state: next, shouldDismiss: false };
  }
  if (state.pointerId < 0 || state.pointerId !== event.pointerId) {
    return { state, shouldDismiss: false };
  }
  const next = copyBackdropState(state);
  const valid = validSample(event) && validConfig(config) && mayOwnBackground(context) &&
    context.closeRevision === state.closeRevision &&
    (context.invalidationRevision ?? 0) === state.invalidationRevision &&
    event.timeMs >= state.lastTimeMs && event.timeMs - state.downTimeMs < config.tapMaxDurationMs &&
    Math.abs(event.windowX - state.downX) <= config.touchSlopVp &&
    Math.abs(event.windowY - state.downY) <= config.touchSlopVp;
  next.eligible = state.eligible && valid;
  if (validSample(event) && event.timeMs >= state.lastTimeMs) next.lastTimeMs = event.timeMs;
  if (event.kind === 'up') {
    return { state: createReaderControlBackdropTouchState(), shouldDismiss: next.eligible };
  }
  return { state: next, shouldDismiss: false };
}

export interface ReaderControlMeasuredTextSize {
  singleLineWidthVp: number;
  heightVp: number;
}

export interface ReaderControlMeasureTextStyle {
  fontFamily: string;
  fontWeight: number;
  fontSizeFp: number;
  lineHeightFp?: number;
  letterSpacingFp?: number;
}

export function measureReaderControlText(
  context: UIContext | undefined,
  text: string,
  style: ReaderControlMeasureTextStyle,
  constraintWidthVp: number,
  densityFallback: number = 1,
): ReaderControlMeasuredTextSize | undefined {
  if (context === undefined) return undefined;
  try {
    const measureUtils = context.getMeasureUtils();
    if (measureUtils === undefined) return undefined;
    const options: MeasureOptions = {
      textContent: text,
      fontSize: `${style.fontSizeFp}fp`,
      fontWeight: style.fontWeight,
      fontFamily: style.fontFamily,
      constraintWidth: constraintWidthVp > 0 ? `${constraintWidthVp}vp` : undefined,
      letterSpacing: style.letterSpacingFp !== undefined ? `${style.letterSpacingFp}fp` : undefined,
      lineHeight: style.lineHeightFp !== undefined ? `${style.lineHeightFp}fp` : undefined,
    };
    const size = measureUtils.measureTextSize(options);
    let widthPx = typeof size.width === 'number' ? size.width : 0;
    const heightPx = typeof size.height === 'number' ? size.height : 0;
    if (constraintWidthVp <= 0 && typeof measureUtils.measureText === 'function') {
      const tightWidthPx = measureUtils.measureText(options);
      if (Number.isFinite(tightWidthPx) && tightWidthPx > 0) widthPx = tightWidthPx;
    }
    const widthVp = typeof context.px2vp === 'function' ? context.px2vp(widthPx) : widthPx / Math.max(1, densityFallback);
    const heightVp = typeof context.px2vp === 'function' ? context.px2vp(heightPx) : heightPx / Math.max(1, densityFallback);
    if (!Number.isFinite(widthVp) || !Number.isFinite(heightVp)) return undefined;
    return { singleLineWidthVp: Math.max(0, widthVp), heightVp: Math.max(0, heightVp) };
  } catch (_error) {
    // Measurement falls back cleanly when UIContext is detached during transitions.
    return undefined;
  }
}

export function readerControlPlaybackSourceKind(
  module: 'tts' | 'autoPage',
  form: ReaderControlForm,
): ReaderSessionMorphSourceKind {
  if (module === 'tts') return form === 'quick' ? 'quickTts' : 'fullTtsPlayback';
  return form === 'quick' ? 'quickAutoPage' : 'fullAutoPagePlayback';
}

export interface ReaderControlPlaybackMeasuredRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface ReaderControlPlaybackProfileReceipt {
  module: 'tts' | 'autoPage';
  identity: string;
  key: string;
  metricsRevision: number;
  fullPanelWidth?: number;
  fullPanelHeight?: number;
  quickPanelHeight?: number;
  sourceRect?: ReaderControlPlaybackMeasuredRect;
  data?: unknown;
}

export interface ReaderControlPlaybackLaunchProfile {
  generation: number;
  kind: 'tts' | 'autoPage';
  requiresNaturalProfile?: boolean;
  receipt?: ReaderControlPlaybackProfileReceipt;
  sourceRect?: ReaderControlPlaybackMeasuredRect;
}

export interface ReaderControlPlaybackSourceMinimum {
  required: boolean;
  receipt: ReaderControlPlaybackProfileReceipt | undefined;
}

export interface ReaderControlThemeStyle {
  ink: string;
  muted: string;
  primary: string;
  panel: string;
  panelSoft: string;
  line: string;
  lineStrong: string;
}

function buildReaderControlThemeStyle(appScheme: string): ReaderControlThemeStyle {
  return {
    ink: readerAppColor('TOK_READ_INK', appScheme),
    muted: readerAppColor('TOK_READ_MUTED', appScheme),
    primary: readerAppColor('TOK_READ_PRIMARY', appScheme),
    panel: readerAppColor('TOK_SURFACE_PANEL', appScheme),
    panelSoft: readerAppColor('TOK_SURFACE_PANEL_SOFT', appScheme),
    line: readerAppColor('TOK_LINE', appScheme),
    lineStrong: readerAppColor('TOK_LINE_STRONG', appScheme),
  };
}

export interface ReaderControlGeometryScene {
  readonly mountedToken?: (lifecycle: number) => boolean;
  readonly active?: (lifecycle: number) => boolean;
  readonly width: () => number;
  readonly height: () => number;
  readonly expanded: () => boolean;
  readonly controlInputEnabled: () => boolean;
  readonly motionSession: () => ReaderControlSessionState;
  readonly lifecycleToken?: () => number;
  readonly directSheet?: () => boolean;
  readonly resolveLayout?: (
    viewportWidth: number,
    viewportHeight: number,
    expanded: boolean,
    metrics: ReaderWindowMetricsSnapshot,
    directSheet: boolean,
  ) => ReaderControlLayoutSnapshot;
  readonly nowMs?: () => number;
  readonly postFrame?: (run: () => void) => void;
  readonly hideTextInput?: () => Promise<void>;
  readonly logKeyboardFailure?: (message: string) => void;
}

export interface ReaderControlGeometryPublication {
  readonly publishTemporaryLayer: (kind: ReaderControlTemporaryInputKind) => void;
  readonly publishTemporaryDismiss: (revision: number) => void;
  readonly publishTemporaryRetire: (revision: number) => void;
}

export interface ReaderControlGeometryEffects {
  readonly dismissFromBackdrop: () => void;
}

function buildFallbackControlLayout(
  viewportWidth: number,
  viewportHeight: number,
  expandedHint: boolean,
  metrics: ReaderWindowMetricsSnapshot,
): ReaderControlLayoutSnapshot {
  const widthClass = readerWidthClassWithHint(viewportWidth, expandedHint);
  const expanded = widthClass === 'expanded';
  const width = viewportWidth > 0 ? viewportWidth : expanded ? 840 : 390;
  const height = viewportHeight > 0 ? viewportHeight : expanded ? 900 : 844;
  const safeHorizontal = readerContentSafeHorizontal(metrics);
  const safeTop = Math.max(readerContentSafeTop(metrics), metrics.statusBarRect.top + metrics.statusBarHeight);
  const safeBottom = readerInteractiveSafeBottom(metrics, false);
  const topBarTop = Math.max(expanded ? 19 : 24, safeTop + 10);
  const topBarWidth = Math.min(expanded ? 702 : 364, Math.max(0, width - Math.max(expanded ? 29 : 13, safeHorizontal) * 2));
  const dockBottomGap = Math.max(expanded ? 20 : 19, safeBottom);
  const fullPanelLeftGap = Math.max(expanded ? 28 : 13, safeHorizontal);
  const fullPanelRightGap = Math.max(expanded ? 28 : 13, safeHorizontal);
  const fullPanelWidth = Math.min(expanded ? 356 : 364, Math.max(0, width - fullPanelLeftGap - fullPanelRightGap));
  const fullPanelTop = Math.max(88, topBarTop + READER_CONTROL_TOP_BAR_HEIGHT + 8);
  const fullPanelHeight = Math.max(0, height - fullPanelTop - Math.max(20, dockBottomGap));
  const quickPanelHeight = Math.min(READER_CONTROL_REGULAR_DOCK_HEIGHT, fullPanelHeight);
  return {
    widthClass,
    viewportWidth: width,
    viewportHeight: height,
    topBarTop,
    topBarHeight: READER_CONTROL_TOP_BAR_HEIGHT,
    topBarVisible: true,
    minimumPanelTop: 0,
    topBarWidth,
    dockBottomGap,
    dockRightGap: fullPanelRightGap,
    dockWidth: Math.min(expanded ? 356 : 364, Math.max(0, width - fullPanelLeftGap - fullPanelRightGap)),
    fullPanelTop,
    fullPanelLeftGap,
    fullPanelRightGap,
    fullPanelWidth,
    fullPanelHeight,
    quickPanelHeight,
    minimumKey: `${width}x${height}:${widthClass}`,
    minimumStatus: 'legacy',
    quickMinimumFits: true,
    fullMinimumFits: true,
    contentBudget: undefined,
    isExpanded: (): boolean => widthClass === 'expanded',
  };
}

export class ReaderControlGeometryHost {
  private readonly scene: ReaderControlGeometryScene;
  private readonly publication: ReaderControlGeometryPublication;
  private readonly effects: ReaderControlGeometryEffects;
  private fallback?: ReaderControlLayoutSnapshot;
  private fallbackWidth: number = -1;
  private fallbackHeight: number = -1;
  private fallbackExpanded: boolean = false;
  private fallbackRevision: number = -1;
  private themeScheme: string = 'day';
  private themeSnapshot: ReaderControlThemeStyle = buildReaderControlThemeStyle('day');
  private structure: string = '';
  private backdropRevision: number = 0;
  private backdropGeometryReady: boolean = false;
  private backdropRegions: ReaderControlBackdropRect[] = [];
  private backdropTouch: ReaderControlBackdropTouchState = createReaderControlBackdropTouchState();
  private temporary: ReaderControlTemporaryInputKind = '';
  private dismissRevision: number = 0;
  private retireRevision: number = 0;
  private playback: ReaderControlPlaybackProfileReceipt | undefined = undefined;

  constructor(
    scene: ReaderControlGeometryScene,
    publication: ReaderControlGeometryPublication,
    effects: ReaderControlGeometryEffects,
  ) {
    this.scene = scene;
    this.publication = publication;
    this.effects = effects;
  }

  get temporaryLayer(): ReaderControlTemporaryInputKind {
    return this.temporary;
  }

  beginMount(): void {
    this.backdropGeometryReady = false;
  }

  retireMinimum(): void {
    this.playback = undefined;
    this.backdropGeometryReady = false;
  }

  layout(windowMetricsRevision: number): ReaderControlLayoutSnapshot {
    const metrics = readerWindowMetrics();
    const width = this.scene.width();
    const height = this.scene.height();
    const expanded = this.scene.expanded();
    const directSheet = this.scene.directSheet !== undefined ? this.scene.directSheet() : false;
    if (this.scene.resolveLayout !== undefined) {
      return this.scene.resolveLayout(width, height, expanded, metrics, directSheet);
    }
    if (this.fallback === undefined || width !== this.fallbackWidth || height !== this.fallbackHeight ||
      expanded !== this.fallbackExpanded || windowMetricsRevision !== this.fallbackRevision) {
      this.fallback = buildFallbackControlLayout(width, height, expanded, metrics);
      this.fallbackWidth = width; this.fallbackHeight = height;
      this.fallbackExpanded = expanded; this.fallbackRevision = windowMetricsRevision;
    }
    return this.fallback;
  }

  panelTheme(scheme: string): ReaderControlThemeStyle {
    if (scheme !== this.themeScheme) {
      this.themeScheme = scheme;
      this.themeSnapshot = buildReaderControlThemeStyle(scheme);
    }
    return this.themeSnapshot;
  }

  refreshEditingEnvironment(): boolean {
    const key = readerControlStructureKey(
      readerWindowMetrics(),
      this.scene.width(),
      this.scene.height(),
      this.scene.expanded(),
    );
    const unchanged = key === this.structure;
    this.structure = key;
    return unchanged;
  }

  acceptPlaybackProfile(receipt: ReaderControlPlaybackProfileReceipt): void {
    this.playback = receipt;
  }

  playbackSourceMinimum(module: 'tts' | 'autoPage', _windowMetricsRevision: number): ReaderControlPlaybackSourceMinimum {
    if (this.playback !== undefined && this.playback.module === module) {
      return { required: false, receipt: this.playback };
    }
    return { required: false, receipt: undefined };
  }

  acceptBackdropRegions(regions: ReaderControlBackdropRect[], ready: boolean): void {
    this.backdropRegions = regions;
    this.backdropGeometryReady = ready;
  }

  invalidateBackdrop(): void {
    this.backdropRevision += 1;
    this.backdropTouch = createReaderControlBackdropTouchState();
  }

  onBackdropTouch(event: TouchEvent): void {
    if (!this.scene.controlInputEnabled() || event.type === TouchType.Cancel) {
      this.backdropTouch = createReaderControlBackdropTouchState();
      return;
    }
    const pointers = event.changedTouches.length > 0 ? event.changedTouches : event.touches;
    const now = this.scene.nowMs !== undefined ? this.scene.nowMs() : Date.now();
    for (let index = 0; index < pointers.length; index += 1) {
      const pointer = pointers[index];
      const touch: ReaderControlBackdropTouchEvent = {
        kind: event.type === TouchType.Down ? 'down' : event.type === TouchType.Up ? 'up' : 'move',
        pointerId: pointer.id,
        windowX: pointer.windowX,
        windowY: pointer.windowY,
        timeMs: now,
      };
      const result = reduceReaderControlBackdropTouch(
        this.backdropTouch,
        touch,
        {
          visible: readerControlHostVisible(this.scene.motionSession()),
          geometryReady: this.backdropGeometryReady,
          heldPointerId: this.scene.motionSession().heldPointerId,
          closeRevision: this.scene.motionSession().closeRevision,
          invalidationRevision: this.backdropRevision,
          excludedRects: this.backdropRegions,
          containsRoundedRect: containsRoundRectPure,
        },
        { tapMaxDurationMs: 500, touchSlopVp: 8 },
      );
      this.backdropTouch = result.state;
      if (result.shouldDismiss) {
        this.effects.dismissFromBackdrop();
        return;
      }
    }
  }

  dismissTemporaryLayers(): void {
    this.retireRevision += 1;
    this.publication.publishTemporaryRetire(this.retireRevision);
    this.dismissRevision += 1;
    this.publication.publishTemporaryDismiss(this.dismissRevision);
    this.temporary = '';
    this.publication.publishTemporaryLayer('');
  }

  onTemporaryLayerChanged(active: boolean, kind: ReaderControlTemporaryInputKind = 'modal'): void {
    const next = active ? kind : '';
    if (this.temporary === next) return;
    this.temporary = next;
    const apply = (): void => {
      this.publication.publishTemporaryLayer(this.temporary);
      this.invalidateBackdrop();
    };
    if (this.scene.postFrame !== undefined) {
      const lifecycle = this.scene.lifecycleToken !== undefined ? this.scene.lifecycleToken() : 0;
      this.scene.postFrame((): void => {
        if (this.scene.active !== undefined && !this.scene.active(lifecycle)) return;
        apply();
      });
      return;
    }
    apply();
  }

  consumeTemporaryBack(): boolean {
    if (this.temporary.length === 0 || !readerControlHostVisible(this.scene.motionSession())) return false;
    this.dismissRevision += 1;
    this.publication.publishTemporaryDismiss(this.dismissRevision);
    return true;
  }

  consumeKeyboardBack(): boolean {
    return this.scene.controlInputEnabled() && consumeReaderControlKeyboardBack(readerWindowMetrics(), this.keyboardHost());
  }

  hideKeyboardIfVisible(): void {
    if (readerControlKeyboardVisible(readerWindowMetrics())) hideReaderControlKeyboard(this.keyboardHost());
  }

  private keyboardHost(): ReaderControlKeyboardHost {
    const lifecycle = this.scene.lifecycleToken !== undefined ? this.scene.lifecycleToken() : 0;
    return {
      hideTextInput: (): Promise<void> =>
        this.scene.hideTextInput !== undefined ? this.scene.hideTextInput() : Promise.resolve(),
      onFailure: (error: Error): void => {
        if (this.scene.mountedToken !== undefined && !this.scene.mountedToken(lifecycle)) return;
        if (this.scene.logKeyboardFailure !== undefined) {
          this.scene.logKeyboardFailure(`ReadingExperience keyboard hide failed: ${error.message}`);
        }
      },
    };
  }
}

export interface ReaderControlPanelLayoutEnvironment {
  readonly layout: () => ReaderControlLayoutSnapshot;
  readonly visualVisibilityProgress: () => number;
  readonly visualExpansionProgress: () => number;
  readonly visualDirectSheet: () => boolean;
  readonly controlPresented: () => boolean;
  readonly directSheetEnabled: () => boolean;
  readonly reduceMotion: () => boolean;
  readonly dockAlignment: () => ReaderControlAlignment;
  readonly motionOffsetY: () => number;
  readonly directSheetTranslateY: () => number;
  readonly dockTranslateY: () => number;
  readonly editingOffset: () => number;
  readonly contentLocation: () => ReaderControlLocation;
  readonly baseContentLocation: () => ReaderControlLocation;
  readonly rootScreenX: () => number;
  readonly rootScreenY: () => number;
  readonly nativeMotionActive: () => boolean;
  readonly launchActive: () => boolean;
  readonly launchFrame: () => ReaderControlMotionFrame;
}

export class ReaderControlPanelLayoutGeometry {
  private readonly env: ReaderControlPanelLayoutEnvironment;
  private directBudgetSource: ReaderControlContentBudget | undefined = undefined;
  private directBudget: ReaderControlContentBudget | undefined = undefined;
  private directBudgetAvailable: number = 0;
  private motionFrameCache: ReaderControlMotionFrameCache = new ReaderControlMotionFrameCache();
  private baseMotionFrameCache: ReaderControlMotionFrameCache = new ReaderControlMotionFrameCache();
  private directSheetMotionFrameCache: ReaderControlMotionFrameCache = new ReaderControlMotionFrameCache();

  constructor(env: ReaderControlPanelLayoutEnvironment) {
    this.env = env;
  }

  isExpanded(): boolean {
    return this.env.layout().isExpanded();
  }

  private islandHeight(capacity: number): number {
    return Math.min(READER_CONTROL_REGULAR_DOCK_HEIGHT, Math.max(0, capacity));
  }

  basePanelHeight(): number {
    return this.islandHeight(this.env.layout().fullPanelHeight);
  }

  baseDockLeft(): number {
    const layout = this.env.layout();
    return readerControlDockLeft(
      layout.viewportWidth,
      layout.fullPanelWidth,
      layout.fullPanelLeftGap,
      layout.fullPanelRightGap,
      this.env.dockAlignment(),
    );
  }

  baseDockTop(): number {
    const layout = this.env.layout();
    return layout.viewportHeight - layout.dockBottomGap - this.basePanelHeight();
  }

  baseLayoutFrame(): ReaderControlMotionFrame {
    if (this.env.launchActive()) return this.env.launchFrame();
    const layout = this.env.layout();
    const expansion = this.directSheetVisible() ? 0 : this.env.visualExpansionProgress();
    const island = this.env.baseContentLocation().level === 'secondary' ? 'module' : 'home';
    return this.baseMotionFrameCache.sample(
      1,
      expansion,
      layout.fullPanelWidth,
      this.basePanelHeight(),
      layout.dockBottomGap,
      this.basePanelHeight(),
      this.directSheetVisible() ? 0 : this.env.motionOffsetY(),
      layout.contentBudget,
      island,
      this.env.reduceMotion(),
    );
  }

  directSheetHeight(): number {
    return this.sheetHeight(this.env.layout());
  }

  private sheetHeight(layout: ReaderControlLayoutSnapshot): number {
    const safeTop = readerVisualSafeTop(readerWindowMetrics());
    return layout.isExpanded()
      ? Math.max(0, layout.viewportHeight - this.directSheetBottom() - Math.max(12, safeTop))
      : Math.min(layout.viewportHeight * 0.78, Math.max(0, layout.viewportHeight - safeTop));
  }

  directSheetLeft(): number {
    const layout = this.env.layout();
    if (layout.isExpanded()) {
      return Math.max(0, layout.viewportWidth - layout.fullPanelWidth - Math.max(12, readerVisualSafeRight(readerWindowMetrics())));
    }
    return readerControlDockLeft(
      layout.viewportWidth,
      layout.fullPanelWidth,
      layout.fullPanelLeftGap,
      layout.fullPanelRightGap,
      this.env.dockAlignment(),
    );
  }

  directSheetTop(): number {
    return this.env.layout().viewportHeight - this.directSheetBottom() - this.directSheetHeight();
  }

  directSheetBottom(): number {
    return this.env.layout().isExpanded() ? Math.max(12, readerVisualSafeBottom(readerWindowMetrics())) : 0;
  }

  directSheetVisible(): boolean {
    return this.sheetPresentation() && (this.env.visualVisibilityProgress() > 0 || this.env.controlPresented());
  }

  directSheetLayoutFrame(): ReaderControlMotionFrame {
    const layout = this.env.layout();
    const height = this.directSheetHeight();
    return this.directSheetMotionFrameCache.sample(
      1,
      1,
      layout.fullPanelWidth,
      height,
      this.directSheetBottom(),
      this.basePanelHeight(),
      0,
      this.directSheetBudget(layout, height),
      'legacy',
      this.env.reduceMotion(),
    );
  }

  layoutFrame(): ReaderControlMotionFrame {
    const measureOpenEndpoint = this.sheetPresentation() || this.env.nativeMotionActive() || !this.env.controlPresented();
    return this.activeFrame(measureOpenEndpoint ? 1 : this.env.visualVisibilityProgress());
  }

  frame(): ReaderControlMotionFrame {
    return this.activeFrame(this.env.visualVisibilityProgress());
  }

  private sheetPresentation(): boolean {
    return this.env.directSheetEnabled() && this.env.visualDirectSheet();
  }

  private activeFrame(visibility: number): ReaderControlMotionFrame {
    if (this.env.launchActive()) return this.env.launchFrame();
    const layout = this.env.layout();
    const height = this.controlPanelHeight();
    const quickHeight = this.controlQuickHeight();
    const reduceMotion = this.env.reduceMotion();
    if (this.sheetPresentation()) {
      return this.motionFrameCache.sample(
        visibility,
        1,
        layout.fullPanelWidth,
        height,
        this.directSheetBottom(),
        quickHeight,
        0,
        this.directSheetBudget(layout, height),
        'legacy',
        reduceMotion,
      );
    }
    const island = this.env.contentLocation().level === 'secondary' ? 'module' : 'home';
    return this.motionFrameCache.sample(
      visibility,
      this.env.visualExpansionProgress(),
      layout.fullPanelWidth,
      height,
      layout.dockBottomGap,
      quickHeight,
      this.env.motionOffsetY(),
      layout.contentBudget,
      island,
      reduceMotion,
    );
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
    const layout = this.env.layout();
    return this.sheetPresentation() ? this.sheetHeight(layout) : this.islandHeight(layout.fullPanelHeight);
  }

  controlQuickHeight(): number {
    if (!this.env.visualDirectSheet()) return this.controlPanelHeight();
    const currentQuickHeight = this.env.layout().quickPanelHeight;
    if (currentQuickHeight !== undefined) return currentQuickHeight;
    return Math.min(Math.max(0, this.controlPanelHeight()), READER_CONTROL_REGULAR_DOCK_HEIGHT);
  }

  dockLeft(): number {
    const layout = this.env.layout();
    if (this.sheetPresentation() && layout.isExpanded()) {
      return Math.max(0, layout.viewportWidth - layout.fullPanelWidth - Math.max(12, readerVisualSafeRight(readerWindowMetrics())));
    }
    return readerControlDockLeft(
      layout.viewportWidth,
      layout.fullPanelWidth,
      layout.fullPanelLeftGap,
      layout.fullPanelRightGap,
      this.env.dockAlignment(),
    );
  }

  dockTop(): number {
    const bottom = this.sheetPresentation() ? this.directSheetBottom() : this.env.layout().dockBottomGap;
    return this.env.layout().viewportHeight - bottom - this.controlPanelHeight();
  }

  presentedDockTop(): number {
    return this.dockTop() + this.env.editingOffset();
  }

  basePresentedDockTop(): number {
    return this.baseDockTop() + (this.directSheetVisible() ? 0 : this.env.editingOffset());
  }

  directSheetPresentedTop(): number {
    return this.directSheetTop() + (this.directSheetVisible() ? this.env.editingOffset() : 0);
  }

  baseContentEditingHeight(): number {
    return this.contentEditingHeight(this.baseLayoutFrame(), this.baseDockLeft(), this.basePresentedDockTop(), this.env.dockTranslateY());
  }

  directSheetContentEditingHeight(): number {
    return this.contentEditingHeight(this.directSheetLayoutFrame(), this.directSheetLeft(), this.directSheetPresentedTop(), 0);
  }

  private contentEditingHeight(frame: ReaderControlMotionFrame, left: number, top: number, translateY: number): number {
    const host = new ReaderRectVp(
      this.env.rootScreenX() + left + frame.content.x,
      this.env.rootScreenY() + top + translateY + frame.content.y,
      frame.content.width,
      frame.content.height,
    );
    return readerKeyboardViewport(readerWindowMetrics(), host).rect.height;
  }

  editingRevealRegion(task: ReaderRectVp): ReaderRectVp {
    const direct = this.directSheetVisible();
    const frame = direct ? this.directSheetLayoutFrame() : this.baseLayoutFrame();
    const left = direct ? this.directSheetLeft() : this.baseDockLeft();
    const top = direct ? this.directSheetPresentedTop() : this.basePresentedDockTop();
    const translateY = direct ? this.env.directSheetTranslateY() + this.env.dockTranslateY() : frame.dock.translateY;
    const layout = this.env.layout();
    const shell = new ReaderRectVp(
      this.env.rootScreenX() + left + frame.shell.x,
      this.env.rootScreenY() + top + translateY + frame.shell.y,
      frame.shell.width,
      frame.shell.height,
    );
    const viewport = readerKeyboardViewport(
      readerWindowMetrics(),
      new ReaderRectVp(this.env.rootScreenX(), this.env.rootScreenY(), layout.viewportWidth, layout.viewportHeight),
      shell,
    );
    return viewport.known && viewport.occluded && shell.height <= viewport.rect.height &&
      task.top >= shell.top - 0.5 && task.top + task.height <= shell.top + shell.height + 0.5
      ? shell
      : task;
  }

  computeEditingOffset(delta: number): number {
    const direct = this.directSheetVisible();
    const frame = direct ? this.directSheetLayoutFrame() : this.baseLayoutFrame();
    const layout = this.env.layout();
    const dockTop = direct ? this.directSheetTop() : this.baseDockTop();
    const limit = Math.max(
      0,
      this.env.rootScreenY() + dockTop + frame.shell.y -
        readerKeyboardViewport(
          readerWindowMetrics(),
          new ReaderRectVp(this.env.rootScreenX(), this.env.rootScreenY(), layout.viewportWidth, layout.viewportHeight),
        ).rect.top,
    );
    return Math.min(0, Math.max(-limit, this.env.editingOffset() - delta));
  }
}
