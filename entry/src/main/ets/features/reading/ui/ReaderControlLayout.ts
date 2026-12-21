import type { UIContext } from '@ohos.arkui.UIContext';
import type { MeasureOptions } from '@ohos.measure';
import { readerControlDockLeft, type ReaderControlAlignment } from '../../../common/reading/ReaderControlPlacement.ts';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors.ts';
import { TOK_CONTENT_MAX_W_TABLET } from '../../../ui/foundation/ReaderLayoutTokens.ts';
import {
  readerReadableFontScale,
  readerScaledBarHeight,
  readerScaledWidth,
} from '../../../ui/foundation/ReaderSurfaceResolvers.ts';
import {
  consumeReaderControlKeyboardBack,
  hideReaderControlKeyboard,
  readerControlKeyboardVisible,
  type ReaderControlKeyboardHost,
} from '../../../ui/foundation/ReaderKeyboardBack.ts';
import { readerWindowMetrics } from '../../../ui/foundation/ReaderWindowEnvironment.ts';
import {
  ReaderRectVp,
  type ReaderWindowMetricsSnapshot,
  readerInteractiveSafeBottom,
  readerInteractiveSafeLeft,
  readerInteractiveSafeRight,
  readerVisualSafeBottom,
  readerVisualSafeRight,
  readerVisualSafeTop,
} from '../../../ui/foundation/ReaderWindowMetrics.ts';
import { readerControlStructureKey, readerKeyboardViewport } from '../../../ui/layout/ReaderKeyboardGeometry.ts';
import { readerBottomSheetBottomPadding, readerBottomSheetViewport } from '../../../ui/layout/ReaderOverlayGeometry.ts';
import {
  readerControlHostVisible,
  type ReaderControlForm,
  type ReaderControlLocation,
  type ReaderControlPage,
  type ReaderControlSessionState,
  type ReaderControlTemporaryInputKind,
  type ReaderControlVisualFrame,
} from '../presentation/ReaderControlState.ts';
import {
  READER_CONTROL_MOTION_CONTENT_INSET_MAX,
  READER_CONTROL_MOTION_CONTENT_TO_NAV_GAP,
  READER_CONTROL_MOTION_ISLAND_TOP,
  READER_CONTROL_MOTION_NAVIGATION_BOTTOM_MARGIN,
  READER_CONTROL_MOTION_NAVIGATION_HEIGHT,
  READER_CONTROL_MOTION_QUICK_CONTENT_HORIZONTAL_RESERVE,
  READER_CONTROL_MOTION_QUICK_CONTENT_VERTICAL_RESERVE,
  READER_CONTROL_TOP_BAR_HEIGHT,
  readerControlIslandContentSlotHeight,
  resolveReaderControlLayout,
  type ReaderControlContentBudget,
  type ReaderControlLayoutSnapshot,
} from './ReaderLayoutGeometry.ts';
import type { ReaderSessionMorphSourceKind } from './ReaderSessionMorphState.ts';

export {
  READER_CONTROL_MOTION_CONTENT_INSET_MAX,
  READER_CONTROL_MOTION_CONTENT_TO_NAV_GAP,
  READER_CONTROL_MOTION_ISLAND_TOP,
  READER_CONTROL_MOTION_NAVIGATION_BOTTOM_MARGIN,
  READER_CONTROL_MOTION_NAVIGATION_HEIGHT,
  READER_CONTROL_MOTION_QUICK_CONTENT_HORIZONTAL_RESERVE,
  READER_CONTROL_MOTION_QUICK_CONTENT_VERTICAL_RESERVE,
  READER_CONTROL_TOP_BAR_HEIGHT,
};
export const READER_CONTROL_MR1_DOCK_TRANSLATE_Y = 18;
export const READER_CONTROL_MR1_TOP_BAR_TRANSLATE_Y = -8;
const READER_CONTROL_MOTION_FULL_CONTENT_VERTICAL_RESERVE = 70;
const READER_CONTROL_MOTION_HEADER_TOP = 19;
const READER_CONTROL_MOTION_HEADER_HEIGHT = 30;
const READER_CONTROL_MOTION_CONTENT_SURFACE_TOP = 57;
const READER_CONTROL_MOTION_CONTENT_TOP_QUICK = 29;
export const READER_CONTROL_MOTION_NAVIGATION_LEFT = 13;
export const READER_CONTROL_MOTION_NAVIGATION_BOTTOM =
  READER_CONTROL_MOTION_NAVIGATION_HEIGHT + READER_CONTROL_MOTION_NAVIGATION_BOTTOM_MARGIN;
const READER_CONTROL_MOTION_NAVIGATION_TRANSLATE_Y = 20;
export const READER_CONTROL_MOTION_NAVIGATION_HORIZONTAL_INSET = 26;
const READER_CONTROL_MOTION_GRABBER_WIDTH = 36;
const READER_CONTROL_MOTION_GRABBER_TOP = 11;
const READER_CONTROL_MOTION_GRABBER_HEIGHT = 4;

export const READER_ISLAND_PLAYBACK_TARGET = 44;
export const READER_ISLAND_PLAYBACK_HORIZONTAL_INSET = 10;
export const READER_ISLAND_PLAYBACK_EDGE_DIAMETER = 26;
// Measure gaps at the painted 26vp skip controls. The 44vp targets already include a transparent gutter.
const PLAYBACK_EDGE_GUTTER = (READER_ISLAND_PLAYBACK_TARGET - READER_ISLAND_PLAYBACK_EDGE_DIAMETER) / 2;
export const READER_ISLAND_PLAYBACK_RIGHT_INSET = READER_ISLAND_PLAYBACK_HORIZONTAL_INSET - PLAYBACK_EDGE_GUTTER;
export const READER_ISLAND_PLAYBACK_TRANSPORT_GAP = Math.max(0, 8 - PLAYBACK_EDGE_GUTTER);

export function readerPlaybackStripShowsBadge(width: number, fontScale: number): boolean {
  const transport = 4 * READER_ISLAND_PLAYBACK_TARGET;
  // stripWidth is measured inside the scroll viewport, after the shared frame's border.
  const frame = READER_ISLAND_PLAYBACK_HORIZONTAL_INSET + READER_ISLAND_PLAYBACK_RIGHT_INSET +
    READER_ISLAND_PLAYBACK_TRANSPORT_GAP;
  const decorations = 2.5 + 34 + 2 * 8;
  const scale = Math.max(1, fontScale);
  const status = 6 + 5 + 4 * 11 * scale;
  const title = 5.5 * 12.5 * scale; // Five CJK characters and a space in the reference chapter label.
  return Number.isFinite(width) && width >= Math.ceil(transport + frame + decorations + Math.max(title, status));
}

export const READER_APPEARANCE_FONT_GRID_GAP = 6;

export interface ReaderAppearanceFontGridLayout {
  readonly gridWidth: number;
  readonly columns: number;
  readonly itemWidth: number;
  readonly itemHeight: number;
  readonly gap: number;
}

export interface ReaderFontDragTarget {
  readonly inBounds: boolean;
  readonly visibleTargetIndex: number;
  readonly targetSlotIndex: number;
}

export interface ReaderPanelScaledControlMetrics {
  readonly choiceVisualMinHeight: number;
  readonly choiceTouchMinHeight: number;
  readonly morePillMinHeight: number;
  readonly moreTouchMinHeight: number;
  readonly paperTileMinHeight: number;
  readonly metricValueMinWidth: number;
  readonly switchRowMinHeight: number;
}

/**
 * Synchronize font grid column and slot geometry with Batch 3's module content width
 * and the live measured grid container width (ignoring stale measurements after resize).
 */
export function resolveReaderAppearanceFontGridLayout(
  availableWidthVp: number,
  measuredGridWidthVp: number,
  measuredForAvailableWidthVp: number,
  horizontalInsetVp: number,
  fontScale: number,
): ReaderAppearanceFontGridLayout {
  const scale = readerReadableFontScale(fontScale);
  const gap = READER_APPEARANCE_FONT_GRID_GAP;
  const validAvailable = Number.isFinite(availableWidthVp) && availableWidthVp > 0 ? availableWidthVp : 286;
  const inset = Number.isFinite(horizontalInsetVp) && horizontalInsetVp >= 0 ? horizontalInsetVp : 36;
  const measurementCurrent = Number.isFinite(measuredGridWidthVp) && measuredGridWidthVp > 0 &&
    Number.isFinite(measuredForAvailableWidthVp) && Math.abs(validAvailable - measuredForAvailableWidthVp) <= 1;
  const gridWidth = measurementCurrent ? measuredGridWidthVp : Math.max(48, validAvailable - inset);
  const minSlotWidth = Math.ceil(46 * scale + 12);
  const maxColumns = scale >= 1.6 ? 3 : 4;
  const columns = Math.max(1, Math.min(maxColumns, Math.floor((gridWidth + gap) / (minSlotWidth + gap))));
  const itemWidth = Math.max(48, Math.floor((gridWidth - gap * Math.max(0, columns - 1)) / columns));
  const itemHeight = readerScaledBarHeight(44, 18, scale, 6);
  return { gridWidth, columns, itemWidth, itemHeight, gap };
}

/** Resolve font drag target slot using rendered grid geometry; out-of-bounds drops cancel safely. */
export function resolveReaderFontDragTarget(
  sourceVisibleIndex: number,
  visibleSlots: readonly string[],
  fullFontOrder: readonly string[],
  layout: ReaderAppearanceFontGridLayout,
  offsetX: number,
  offsetY: number,
): ReaderFontDragTarget {
  const invalid: ReaderFontDragTarget = { inBounds: false, visibleTargetIndex: -1, targetSlotIndex: -1 };
  if (
    !Number.isInteger(sourceVisibleIndex) ||
    sourceVisibleIndex < 0 ||
    sourceVisibleIndex >= visibleSlots.length ||
    !Number.isFinite(offsetX) ||
    !Number.isFinite(offsetY) ||
    layout.columns <= 0 ||
    layout.itemWidth <= 0 ||
    layout.itemHeight <= 0
  ) {
    return invalid;
  }
  if (visibleSlots[sourceVisibleIndex] === 'import') return invalid;

  const colStep = layout.itemWidth + layout.gap;
  const rowStep = layout.itemHeight + layout.gap;
  const sourceCol = sourceVisibleIndex % layout.columns;
  const sourceRow = Math.floor(sourceVisibleIndex / layout.columns);
  const dropX = sourceCol * colStep + layout.itemWidth / 2 + offsetX;
  const dropY = sourceRow * rowStep + layout.itemHeight / 2 + offsetY;

  const rows = Math.ceil(visibleSlots.length / layout.columns);
  const totalWidth = layout.columns * layout.itemWidth + Math.max(0, layout.columns - 1) * layout.gap;
  const totalHeight = rows * layout.itemHeight + Math.max(0, rows - 1) * layout.gap;
  const margin = Math.min(18, Math.max(10, layout.gap + 8));
  if (dropX < -margin || dropX > totalWidth + margin || dropY < -margin || dropY > totalHeight + margin) {
    return invalid;
  }

  const targetCol = Math.max(0, Math.min(layout.columns - 1, Math.round((dropX - layout.itemWidth / 2) / colStep)));
  const targetRow = Math.max(0, Math.min(rows - 1, Math.round((dropY - layout.itemHeight / 2) / rowStep)));
  const visibleTargetIndex = targetRow * layout.columns + targetCol;
  if (visibleTargetIndex < 0 || visibleTargetIndex >= visibleSlots.length) {
    return invalid;
  }
  const targetSlot = visibleSlots[visibleTargetIndex];
  if (targetSlot === 'import') return invalid;
  const targetSlotIndex = fullFontOrder.indexOf(targetSlot);
  if (targetSlotIndex < 0) return invalid;
  return { inBounds: true, visibleTargetIndex, targetSlotIndex };
}

export function resolveReaderAppearancePaperColumns(availableWidthVp: number, fontScale: number): 2 | 4 {
  const scale = readerReadableFontScale(fontScale);
  if (scale >= 1.6) return 2;
  if (scale >= 1.3 && Number.isFinite(availableWidthVp) && availableWidthVp > 0 && availableWidthVp < 300) return 2;
  return 4;
}

export function resolveReaderPanelControlMetrics(fontScale: number): ReaderPanelScaledControlMetrics {
  const scale = readerReadableFontScale(fontScale);
  const choiceTouchMinHeight = readerScaledBarHeight(44, 17, scale, 5);
  const morePillMinHeight = readerScaledBarHeight(30, 16, scale, 5);
  return {
    choiceVisualMinHeight: readerScaledBarHeight(34, 17, scale, 5),
    choiceTouchMinHeight,
    morePillMinHeight,
    moreTouchMinHeight: Math.max(44, morePillMinHeight),
    paperTileMinHeight: readerScaledBarHeight(44, 16, scale, 6),
    metricValueMinWidth: readerScaledWidth(46, scale),
    switchRowMinHeight: readerScaledBarHeight(44, 18, scale, 6),
  };
}

export const READER_CONTROL_REGULAR_DOCK_HEIGHT = 330;
export const READER_CONTROL_TOP_BAR_EDGE_ACTION_SIZE = 44;
const READER_CONTROL_HOME_TOP_ROW_HEIGHT = 198;
// Symmetric outer margin matching the 13vp content inset: 38vp rail + 10vp
// gutter = 48vp quick-content reserve, and the rail's right edge is flush
// with the dock's right edge (13vp from the viewport edge on phones).
const READER_CONTROL_CONTENT_PADDING_RIGHT = 13;

export const READER_CONTROL_BRIGHTNESS_RAIL_WIDTH = 38;
export const READER_CONTROL_BRIGHTNESS_RAIL_HEIGHT = READER_CONTROL_HOME_TOP_ROW_HEIGHT;
export const READER_CONTROL_BRIGHTNESS_ICON_SIZE = 20;
export const READER_CONTROL_BRIGHTNESS_ICON_TOP = 9;
export const READER_CONTROL_BRIGHTNESS_TRACK_WIDTH = 8;
export const READER_CONTROL_BRIGHTNESS_TRACK_HIT_WIDTH = READER_CONTROL_BRIGHTNESS_RAIL_WIDTH;
export const READER_CONTROL_BRIGHTNESS_AUTO_HIT_WIDTH = READER_CONTROL_BRIGHTNESS_RAIL_WIDTH;
export const READER_CONTROL_BRIGHTNESS_AUTO_HIT_HEIGHT = READER_CONTROL_BRIGHTNESS_RAIL_WIDTH - 2;
export const READER_CONTROL_BRIGHTNESS_CONTROL_GAP = 12;
export const READER_CONTROL_BRIGHTNESS_AUTO_PILL_SIZE = 20;
export const READER_CONTROL_BRIGHTNESS_MIN_TRACK_HEIGHT = 44;
export const READER_CONTROL_BRIGHTNESS_TRACK_HEIGHT = READER_CONTROL_BRIGHTNESS_RAIL_HEIGHT -
  READER_CONTROL_BRIGHTNESS_RAIL_WIDTH - READER_CONTROL_BRIGHTNESS_ICON_SIZE / 2 -
  READER_CONTROL_BRIGHTNESS_AUTO_PILL_SIZE / 2 - 2 * READER_CONTROL_BRIGHTNESS_CONTROL_GAP;

export const READER_CONTROL_HOME_SECTION_GAP = 10;
export const READER_CONTROL_HOME_SHORT_ACTION_HEIGHT = 44;
export const READER_CONTROL_HOME_QUICK_ACTION_HEIGHT = 76;
export const READER_CONTROL_HOME_CHAPTER_PROGRESS_HEIGHT = 108;
// The 108vp home card supersedes the 106vp mockup. Keep its lower edge and the four navigation buttons fixed.
const HOME_CONTENT_TOP = READER_CONTROL_REGULAR_DOCK_HEIGHT - READER_CONTROL_MOTION_NAVIGATION_BOTTOM -
  READER_CONTROL_MOTION_CONTENT_TO_NAV_GAP - READER_CONTROL_HOME_QUICK_ACTION_HEIGHT -
  READER_CONTROL_HOME_SECTION_GAP - READER_CONTROL_HOME_CHAPTER_PROGRESS_HEIGHT;

export const READER_CONTROL_PROGRESS_MIN = 0;
export const READER_CONTROL_PROGRESS_MAX = 100;
export const READER_CONTROL_PROGRESS_STEP = 0.1;
export const READER_CONTROL_BRIGHTNESS_MIN = 1;
export const READER_CONTROL_BRIGHTNESS_MAX = 100;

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

export interface ReaderControlVerticalHitBounds {
  readonly y: number;
  readonly height: number;
}

export interface ReaderControlTouchBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Clamps the bookmark pill vertical hit region strictly inside its bookmark lane bounds. */
export function readerControlBookmarkPillHitBounds(
  bookmarkHeight: number,
  bookmarkLaneHeight: number,
): ReaderControlVerticalHitBounds {
  const safePillHeight = Number.isFinite(bookmarkHeight) ? Math.max(0, bookmarkHeight) : 0;
  const safeLaneHeight = Number.isFinite(bookmarkLaneHeight) ? Math.max(0, bookmarkLaneHeight) : 0;
  const hitHeight = Math.max(safePillHeight, Math.min(44, safeLaneHeight));
  return {
    y: -(hitHeight - safePillHeight) / 2,
    height: hitHeight,
  };
}

/** Bounds the automatic-brightness button touch target horizontally to the 38vp brightness rail. */
export function readerControlBrightnessAutoHitRegion(
  buttonWidth: number,
  buttonHeight: number,
): ReaderControlTouchBounds {
  const hitWidth = Math.max(buttonWidth, READER_CONTROL_BRIGHTNESS_RAIL_WIDTH);
  const hitHeight = Math.max(44, buttonHeight);
  return {
    x: hitWidth > buttonWidth ? -(hitWidth - buttonWidth) / 2 : 0,
    y: hitHeight > buttonHeight ? -(hitHeight - buttonHeight) / 2 : 0,
    width: hitWidth,
    height: hitHeight,
  };
}

export interface ReaderControlMotionBounds {
  width: number;
  fullHeight: number;
  quickHeight: number;
  bottomGap: number;
  contentBudget?: ReaderControlContentBudget;
}

interface ReaderControlVisibilityActor {
  translateY: number;
  opacity: number;
}

interface ReaderControlWholeVisibilityFrame {
  topBar: ReaderControlVisibilityActor;
  dock: ReaderControlVisibilityActor;
}

export interface ReaderControlMotionFrame {
  progress: number;
  visibility: number;
  topBar: ReaderControlVisibilityActor;
  dock: ReaderControlVisibilityActor;
  shell: ReaderControlActorFrame;
  grabber: ReaderControlActorFrame;
  header: ReaderControlActorFrame;
  contentSurface: ReaderControlActorFrame;
  content: ReaderControlActorFrame;
  brightness: ReaderControlActorFrame;
  navigation: ReaderControlActorFrame;
}

function positive(value: number, fallback: number): number {
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

export function readerControlHasFullContentSurface(module: string | undefined): boolean {
  return module === 'directory' || module === 'appearance' || module === 'settings';
}

export function readerControlActorVisible(opacity: number): boolean {
  return opacity > 0.01;
}

export function readerControlHasQuickContentSurface(module: string | undefined): boolean {
  return module === 'directory';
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

function sampleReaderControlWholeVisibility(
  visibility: number,
): ReaderControlWholeVisibilityFrame {
  const hidden = 1 - visibility;
  return {
    topBar: { translateY: READER_CONTROL_MR1_TOP_BAR_TRANSLATE_Y * hidden, opacity: visibility },
    dock: { translateY: READER_CONTROL_MR1_DOCK_TRANSLATE_Y * hidden, opacity: visibility },
  };
}

export function sampleReaderControlMotionComposition(
  frame: ReaderControlVisualFrame,
  bounds: ReaderControlMotionBounds,
  island: 'legacy' | 'home' | 'module' = 'legacy',
): ReaderControlMotionFrame {
  const p = island === 'legacy' ? readerControlUnit(frame.expansionProgress) : 0;
  const visibility = readerControlUnit(frame.visibilityProgress);
  const whole = sampleReaderControlWholeVisibility(visibility);
  const height = bounds.quickHeight + (bounds.fullHeight - bounds.quickHeight) * p;
  const shellY = bounds.fullHeight - height;
  const navigationHeight = bounds.contentBudget?.navigationHeightVp ?? READER_CONTROL_MOTION_NAVIGATION_HEIGHT;
  const isIsland = island !== 'legacy';
  const navigationBottom = navigationHeight + (isIsland ? READER_CONTROL_MOTION_NAVIGATION_BOTTOM_MARGIN :
    READER_CONTROL_MOTION_CONTENT_INSET_MAX);
  const insetTop = island === 'home' ? HOME_CONTENT_TOP : READER_CONTROL_MOTION_ISLAND_TOP;
  const islandContentTop = shellY + insetTop;
  const islandContentHeight = readerControlIslandContentSlotHeight(height, navigationHeight, insetTop);
  const quickContentHeight = isIsland
    ? islandContentHeight
    : (bounds.contentBudget?.quickContentHeightVp ?? Math.min(
      READER_CONTROL_HOME_TOP_ROW_HEIGHT,
      Math.max(0, bounds.quickHeight - READER_CONTROL_MOTION_QUICK_CONTENT_VERTICAL_RESERVE),
    ));
  const fullContentHeight = bounds.contentBudget?.fullContentHeightVp ??
    Math.max(0, bounds.fullHeight - READER_CONTROL_MOTION_FULL_CONTENT_VERTICAL_RESERVE);
  const headerHeight = bounds.contentBudget?.headerHeightVp ?? READER_CONTROL_MOTION_HEADER_HEIGHT;
  const contentTopFull = bounds.contentBudget === undefined
    ? READER_CONTROL_MOTION_CONTENT_SURFACE_TOP
    : READER_CONTROL_MOTION_HEADER_TOP + headerHeight + 8;
  const inset = Math.min(READER_CONTROL_MOTION_CONTENT_INSET_MAX, bounds.width / 4);
  const fullContentWidth = Math.max(0, bounds.width - inset * 2);
  const quickContentWidth = Math.max(0, fullContentWidth - READER_CONTROL_MOTION_QUICK_CONTENT_HORIZONTAL_RESERVE);
  const brightnessWidth = READER_CONTROL_BRIGHTNESS_RAIL_WIDTH;
  const brightnessRight = READER_CONTROL_CONTENT_PADDING_RIGHT;
  const brightnessHeight = isIsland
    ? islandContentHeight
    : (bounds.contentBudget === undefined
      ? Math.min(READER_CONTROL_HOME_TOP_ROW_HEIGHT, Math.max(0, bounds.quickHeight - navigationBottom - READER_CONTROL_MOTION_CONTENT_TOP_QUICK))
      : bounds.contentBudget.brightnessContentHeightVp ?? quickContentHeight);
  const contentX = inset;
  const contentY = isIsland
    ? islandContentTop
    : shellY + READER_CONTROL_MOTION_CONTENT_TOP_QUICK + (contentTopFull - READER_CONTROL_MOTION_CONTENT_TOP_QUICK) * p;
  const contentWidth = island === 'module'
    ? fullContentWidth
    : quickContentWidth + (fullContentWidth - quickContentWidth) * p;
  const contentHeight = quickContentHeight + (fullContentHeight - quickContentHeight) * p;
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
    header: readerControlActor(inset, shellY + READER_CONTROL_MOTION_HEADER_TOP, fullContentWidth, headerHeight, island === 'module' ? 0 : p),
    contentSurface: readerControlActor(inset, shellY + contentTopFull, fullContentWidth, fullContentHeight, island === 'module' ? 0 : p),
    content: readerControlActor(contentX, contentY, contentWidth, contentHeight, 1),
    brightness: readerControlActor(
      bounds.width - brightnessRight - brightnessWidth + (brightnessWidth + brightnessRight) * p,
      isIsland ? islandContentTop : shellY + READER_CONTROL_MOTION_CONTENT_TOP_QUICK,
      brightnessWidth,
      brightnessHeight,
      island === 'module' ? 0 : (brightnessHeight > 0 ? 1 - p : 0),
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
      this.budget === contentBudget &&
      this.island === island &&
      this.reduced === reduced
    ) {
      return this.frame;
    }
    const frame = sampleReaderControlMotionComposition(
      { visibilityProgress: visibility, expansionProgress: island === 'legacy' ? progress : 0 },
      readerControlMotionBounds(width, height, gap, island === 'legacy' ? quickHeight : height, contentBudget),
      island,
    );
    if (reduced) {
      frame.topBar.translateY = 0;
      frame.dock.translateY = 0;
    }
    this.visibility = visibility;
    this.progress = progress;
    this.width = width;
    this.height = height;
    this.gap = gap;
    this.quickHeight = quickHeight;
    this.budget = contentBudget;
    this.island = island;
    this.reduced = reduced;
    this.frame = frame;
    return frame;
  }
}

export type ReaderControlBackdropTouchKind = 'down' | 'move' | 'up' | 'cancel';

export interface ReaderControlBackdropTouchSample {
  id: number;
  windowX: number;
  windowY: number;
}

export interface ReaderControlBackdropTouchInput {
  kind: ReaderControlBackdropTouchKind;
  pointers: ReaderControlBackdropTouchSample[];
}

export interface ReaderControlBackdropRect {
  x: number;
  y: number;
  width: number;
  height: number;
  borderRadius?: number;
}

interface ReaderControlBackdropTouchEvent {
  kind: ReaderControlBackdropTouchKind;
  pointerId: number;
  windowX: number;
  windowY: number;
  timeMs: number;
}

interface ReaderControlBackdropTouchContext {
  visible: boolean;
  geometryReady: boolean;
  heldPointerId: number;
  closeRevision: number;
  excludedRects: ReaderControlBackdropRect[];
  containsRoundedRect?: (rect: ReaderControlBackdropRect, x: number, y: number) => boolean;
  invalidationRevision?: number;
}

interface ReaderControlBackdropTouchConfig {
  tapMaxDurationMs: number;
  touchSlopVp: number;
}

interface ReaderControlBackdropTouchState {
  pointerId: number;
  eligible: boolean;
  downX: number;
  downY: number;
  downTimeMs: number;
  lastTimeMs: number;
  closeRevision: number;
  invalidationRevision: number;
}

interface ReaderControlBackdropTouchResult {
  state: ReaderControlBackdropTouchState;
  shouldDismiss: boolean;
}

function createReaderControlBackdropTouchState(): ReaderControlBackdropTouchState {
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

function reduceReaderControlBackdropTouch(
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

interface ReaderControlMeasuredTextSize {
  singleLineWidthVp: number;
  heightVp: number;
}

interface ReaderControlMeasureTextStyle {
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

interface ReaderControlPlaybackProfileReceipt {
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

interface ReaderControlPlaybackSourceMinimum {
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
  readonly directSheet?: () => boolean;
  readonly controlInputEnabled: () => boolean;
  readonly motionSession: () => ReaderControlSessionState;
  readonly lifecycleToken?: () => number;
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

export interface ReaderControlMoreSheetBudget {
  readonly surfaceWidth: number;
  readonly maxSurfaceHeight: number;
  readonly initialNetWidth: number;
  readonly initialNetHeight: number;
}

/** Conservative frame-1 net dimensions inside MoreDetailsSheet + MoreDetailsModuleContent padding. */
export function resolveReaderControlMoreSheetBudget(
  layout: ReaderControlLayoutSnapshot,
  metrics: ReaderWindowMetricsSnapshot,
  headerHeight: number,
  contentBottomInset: number,
): ReaderControlMoreSheetBudget {
  // reader-control-details sheet maxWidth (full phone width, 720vp tablet cap).
  const surfaceWidth = Math.max(0, Math.min(layout.viewportWidth, TOK_CONTENT_MAX_W_TABLET));
  const maxSurfaceHeight = Math.max(1, Math.min(540, layout.fullPanelHeight - 84)) + 64;
  const sheetViewport = readerBottomSheetViewport(metrics);
  const clippedWidth = sheetViewport.viewport.width > 0
    ? Math.min(surfaceWidth, sheetViewport.viewport.width)
    : surfaceWidth;
  const capHeight = sheetViewport.viewport.height > 0
    ? Math.min(maxSurfaceHeight, sheetViewport.viewport.height)
    : maxSurfaceHeight;
  const bottomPadding = readerBottomSheetBottomPadding(sheetViewport.bottomSafeInset, contentBottomInset);
  const slotHeight = Math.max(0, capHeight - Math.max(0, headerHeight) - bottomPadding);
  return {
    surfaceWidth,
    maxSurfaceHeight,
    initialNetWidth: Math.max(1, clippedWidth - 32),
    initialNetHeight: Math.max(1, slotHeight),
  };
}

export class ReaderControlGeometryHost {
  private readonly scene: ReaderControlGeometryScene;
  private readonly publication: ReaderControlGeometryPublication;
  private readonly effects: ReaderControlGeometryEffects;
  private cachedLayout?: ReaderControlLayoutSnapshot;
  private cachedWidth: number = -1;
  private cachedHeight: number = -1;
  private cachedExpanded: boolean = false;
  private cachedDirectSheet: boolean = true;
  private cachedRevision: number = -1;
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
    const width = this.scene.width();
    const height = this.scene.height();
    const expanded = this.scene.expanded();
    const directSheet = this.scene.directSheet !== undefined ? this.scene.directSheet() : true;
    if (this.cachedLayout === undefined || width !== this.cachedWidth || height !== this.cachedHeight ||
      expanded !== this.cachedExpanded || directSheet !== this.cachedDirectSheet ||
      windowMetricsRevision !== this.cachedRevision) {
      this.cachedLayout = resolveReaderControlLayout(width, height, expanded, readerWindowMetrics(), 0, undefined, directSheet);
      this.cachedWidth = width; this.cachedHeight = height;
      this.cachedExpanded = expanded; this.cachedDirectSheet = directSheet;
      this.cachedRevision = windowMetricsRevision;
    }
    return this.cachedLayout;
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

  onBackdropTouch(input: ReaderControlBackdropTouchInput): void {
    if (!this.scene.controlInputEnabled() || input.kind === 'cancel') {
      this.backdropTouch = createReaderControlBackdropTouchState();
      return;
    }
    const now = this.scene.nowMs !== undefined ? this.scene.nowMs() : Date.now();
    for (let index = 0; index < input.pointers.length; index += 1) {
      const pointer = input.pointers[index];
      const touch: ReaderControlBackdropTouchEvent = {
        kind: input.kind,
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
  readonly directSheetTranslateY: () => number;
  readonly dockTranslateY: () => number;
  readonly editingOffset: () => number;
  readonly directSheetEditingOffset?: () => number;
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

  private baseDockWidth(layout: ReaderControlLayoutSnapshot): number {
    return layout.dockWidth > 0 ? layout.dockWidth : layout.fullPanelWidth;
  }

  basePanelHeight(): number {
    return this.islandHeight(this.env.layout().fullPanelHeight);
  }

  baseDockLeft(): number {
    const layout = this.env.layout();
    return this.alignedDockLeft(layout, this.baseDockWidth(layout));
  }

  private alignedDockLeft(layout: ReaderControlLayoutSnapshot, panelWidth: number): number {
    return readerControlDockLeft(
      layout.viewportWidth,
      panelWidth,
      layout.fullPanelLeftGap,
      layout.fullPanelRightGap,
      this.env.dockAlignment(),
    );
  }

  baseDockTop(): number {
    const layout = this.env.layout();
    return layout.viewportHeight - layout.dockBottomGap - this.islandHeight(layout.fullPanelHeight);
  }

  baseLayoutFrame(): ReaderControlMotionFrame {
    if (this.env.launchActive()) return this.env.launchFrame();
    const layout = this.env.layout();
    const expansion = this.directSheetVisible() ? 0 : this.env.visualExpansionProgress();
    return this.sampleIslandFrame(this.baseMotionFrameCache, layout,
      this.env.baseContentLocation(), 1, expansion, this.islandHeight(layout.fullPanelHeight));
  }

  directSheetHeight(): number {
    return this.sheetHeight(this.env.layout());
  }

  private sheetHeight(layout: ReaderControlLayoutSnapshot): number {
    const metrics = readerWindowMetrics();
    const safeTop = Math.max(readerVisualSafeTop(metrics), metrics.statusBarRect.top + metrics.statusBarHeight);
    return layout.isExpanded()
      ? Math.max(0, layout.viewportHeight - this.sheetBottom(layout) - Math.max(12, safeTop))
      : Math.min(layout.viewportHeight * 0.78, Math.max(0, layout.viewportHeight - safeTop));
  }

  directSheetLeft(): number {
    const layout = this.env.layout();
    if (layout.isExpanded()) {
      const metrics = readerWindowMetrics();
      return readerControlDockLeft(
        layout.viewportWidth,
        layout.fullPanelWidth,
        Math.max(12, readerInteractiveSafeLeft(metrics)),
        Math.max(12, readerInteractiveSafeRight(metrics)),
        this.env.dockAlignment(),
      );
    }
    return this.alignedDockLeft(layout, layout.fullPanelWidth);
  }

  directSheetTop(): number {
    const layout = this.env.layout();
    return layout.viewportHeight - this.sheetBottom(layout) - this.sheetHeight(layout);
  }

  directSheetBottom(): number {
    return this.sheetBottom(this.env.layout());
  }

  private sheetBottom(layout: ReaderControlLayoutSnapshot): number {
    return layout.isExpanded() ? Math.max(12, readerInteractiveSafeBottom(readerWindowMetrics(), false)) : 0;
  }

  directSheetVisible(): boolean {
    return this.sheetPresentation() && (this.env.visualVisibilityProgress() > 0 || this.env.controlPresented());
  }

  directSheetLayoutFrame(): ReaderControlMotionFrame {
    const layout = this.env.layout();
    return this.sampleSheetFrame(this.directSheetMotionFrameCache, layout, 1,
      this.sheetHeight(layout), this.islandHeight(layout.fullPanelHeight));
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
    if (this.sheetPresentation()) {
      const height = this.sheetHeight(layout);
      return this.sampleSheetFrame(this.motionFrameCache, layout, visibility,
        height, layout.quickPanelHeight ?? this.islandHeight(height));
    }
    const height = this.islandHeight(layout.fullPanelHeight);
    return this.sampleIslandFrame(this.motionFrameCache, layout, this.env.contentLocation(), visibility,
      this.env.visualExpansionProgress(), this.quickHeight(layout, height));
  }

  private sampleIslandFrame(cache: ReaderControlMotionFrameCache, layout: ReaderControlLayoutSnapshot,
    location: ReaderControlLocation, visibility: number, expansion: number, quickHeight: number): ReaderControlMotionFrame {
    return cache.sample(visibility, expansion, this.baseDockWidth(layout), this.islandHeight(layout.fullPanelHeight),
      layout.dockBottomGap, quickHeight, layout.contentBudget,
      location.level === 'secondary' ? 'module' : 'home', this.env.reduceMotion());
  }

  private sampleSheetFrame(cache: ReaderControlMotionFrameCache, layout: ReaderControlLayoutSnapshot,
    visibility: number, height: number, quickHeight: number): ReaderControlMotionFrame {
    return cache.sample(visibility, 1, layout.fullPanelWidth, height, this.sheetBottom(layout),
      quickHeight, this.directSheetBudget(layout, height), 'legacy', this.env.reduceMotion());
  }

  private directSheetBudget(layout: ReaderControlLayoutSnapshot, height: number): ReaderControlContentBudget | undefined {
    const source = layout.contentBudget;
    if (source === undefined) return undefined;
    const safeBottom = layout.isExpanded() ? 0 : readerInteractiveSafeBottom(readerWindowMetrics(), false);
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
    return this.quickHeight(this.env.layout(), this.controlPanelHeight());
  }

  private quickHeight(layout: ReaderControlLayoutSnapshot, height: number): number {
    return this.sheetPresentation() ? layout.quickPanelHeight ?? this.islandHeight(height) : height;
  }

  directSheetEditingOffset(): number {
    return this.env.directSheetEditingOffset !== undefined ? this.env.directSheetEditingOffset() : this.env.editingOffset();
  }

  basePresentedDockTop(): number {
    return this.baseDockTop() + (this.directSheetVisible() ? 0 : this.env.editingOffset());
  }

  directSheetPresentedTop(): number {
    return this.directSheetTop() + (this.directSheetVisible() ? this.directSheetEditingOffset() : 0);
  }

  dockBounds(translateY: number = 0): ReaderControlBackdropRect {
    const direct = this.directSheetVisible();
    const shell = direct ? this.directSheetLayoutFrame().shell : this.baseLayoutFrame().shell;
    return {
      x: this.env.rootScreenX() + (direct ? this.directSheetLeft() : this.baseDockLeft()),
      y: this.env.rootScreenY() + (direct ? this.directSheetPresentedTop() : this.basePresentedDockTop()) + shell.y + translateY,
      width: shell.width,
      height: shell.height,
      borderRadius: 24,
    };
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
    const translateY = direct ? this.env.directSheetTranslateY() + this.env.dockTranslateY() : this.env.dockTranslateY();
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
    const current = direct ? this.directSheetEditingOffset() : this.env.editingOffset();
    return Math.min(0, Math.max(-limit, current - delta));
  }
}

export function readerControlSettingsPageTurnStacked(availableWidth: number, fontScale: number): boolean {
  return fontScale >= 1.3 || availableWidth < 336;
}

export function readerControlSettingsTimeoutStacked(availableWidth: number, fontScale: number): boolean {
  return fontScale >= 1.15 || availableWidth < 440;
}
