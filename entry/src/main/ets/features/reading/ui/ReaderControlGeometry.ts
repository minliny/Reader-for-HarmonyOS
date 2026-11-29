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
    if (tablet) {
      this.sheetRadiusBottom = 0;
      this.moduleNavH = 79;
      this.moduleNavBottomGap = 0;
      this.moduleNavRadiusTop = 0;
    } else {
      this.sheetRadiusBottom = 24;
      this.moduleNavH = 80;
      this.moduleNavBottomGap = 14;
      this.moduleNavRadiusTop = 12;
    }
  }
}
