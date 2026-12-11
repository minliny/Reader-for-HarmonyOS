import { readerAppColor } from '../foundation/ReaderThemeRegistry';
import type { ReaderAppColorRole } from '../foundation/ReaderThemeRegistry';
import { readerWindowMetrics } from '../foundation/ReaderWindowEnvironment';
import { TOK_CONTENT_MAX_W_TABLET, TOK_SCREEN_INSET } from '../foundation/ReaderLayoutTokens';
export { readerNativeScrolledHeaderSolid } from '../layout/ReaderFrameStyle';
export { READER_EFFECT_SYS_OPTIONS } from '../layout/ReaderPageNativeAttributes';

export type ReaderSurfaceElevationKind = 'embedded' | 'fixed' | 'floating' | 'raised' | 'popover' | 'sheet' | 'card' | 'cover' | 'control' | 'dialog';
class ReaderSurfaceElevationSpec {
  readonly radiusVp: number;
  readonly offsetYVp: number;
  readonly shadowRole: ReaderAppColorRole;
  constructor(radiusVp: number, offsetYVp: number, shadowRole: ReaderAppColorRole) {
    this.radiusVp = radiusVp; this.offsetYVp = offsetYVp; this.shadowRole = shadowRole;
  }
}

// The material relationship owns the lift. Fixed position does not imply
// elevation; cover and reader-body lighting retain their own theme roles.
const FLAT_ELEVATION = new ReaderSurfaceElevationSpec(0, 0, 'app.surface.transparent');
const CHROME_SHADOW_RADIUS_VP = 8;
const CHROME_SHADOW_OFFSET_VP = 2;
const FLOATING_ELEVATION = new ReaderSurfaceElevationSpec(CHROME_SHADOW_RADIUS_VP, CHROME_SHADOW_OFFSET_VP, 'app.navigation.floatingShadow');
const RAISED_ELEVATION = new ReaderSurfaceElevationSpec(CHROME_SHADOW_RADIUS_VP, CHROME_SHADOW_OFFSET_VP, 'app.chrome.raisedShadowAmbient');
const POPOVER_ELEVATION = new ReaderSurfaceElevationSpec(10, 3, 'app.shadow.menu');
const SHEET_ELEVATION = new ReaderSurfaceElevationSpec(12, -2, 'app.shadow.sheet');
const CARD_ELEVATION = new ReaderSurfaceElevationSpec(2, 1, 'TOK_DOWNLOAD_SHADOW');
const COVER_ELEVATION = new ReaderSurfaceElevationSpec(26, 8, 'app.shadow.cover');
const CONTROL_ELEVATION = new ReaderSurfaceElevationSpec(4, 2, 'app.shadow.control');
const DIALOG_ELEVATION = new ReaderSurfaceElevationSpec(14, 4, 'app.shadow.dialog');

function resolveSurfaceElevationSpec(kind: ReaderSurfaceElevationKind): ReaderSurfaceElevationSpec {
  if (kind === 'embedded' || kind === 'fixed') return FLAT_ELEVATION;
  if (kind === 'floating') return FLOATING_ELEVATION;
  if (kind === 'raised') return RAISED_ELEVATION;
  if (kind === 'popover') return POPOVER_ELEVATION;
  if (kind === 'sheet') return SHEET_ELEVATION;
  if (kind === 'card') return CARD_ELEVATION;
  if (kind === 'cover') return COVER_ELEVATION;
  if (kind === 'control') return CONTROL_ELEVATION;
  if (kind === 'dialog') return DIALOG_ELEVATION;
  throw new Error('Unknown Reader surface elevation');
}

/** ArkUI ShadowOptions radius/offset are physical px (SDK common.d.ts:7484).
 * Specs are logical vp, resolved once through the live window density. */
export function readerSurfaceElevation(kind: ReaderSurfaceElevationKind, scheme: string): ShadowOptions {
  const spec = resolveSurfaceElevationSpec(kind);
  const observedDensity = readerWindowMetrics().densityPixels;
  const density = Number.isFinite(observedDensity) && observedDensity > 0 ? observedDensity : 1;
  if (kind === 'raised' || kind === 'sheet' || kind === 'popover' || kind === 'floating' || kind === 'dialog') {
    // The actual material node owns its native border, radius and shadow.
    // No second bitmap, independent bounds or destination-out mask.
    return { radius: spec.radiusVp * density, offsetX: 0, offsetY: spec.offsetYVp * density,
      color: readerAppColor(spec.shadowRole, scheme), type: ShadowType.COLOR, fill: false };
  }
  return { radius: spec.radiusVp * density, offsetX: 0, offsetY: spec.offsetYVp * density,
    color: readerAppColor(spec.shadowRole, scheme) };
}

export function readerFrostedSurfaceElevation(
  kind: 'floating' | 'raised' | 'popover' | 'sheet',
  scheme: string,
): ShadowOptions {
  const observedDensity = readerWindowMetrics().densityPixels;
  const density = Number.isFinite(observedDensity) && observedDensity > 0 ? observedDensity : 1;
  if (kind === 'sheet') {
    return {
      radius: (scheme === 'night' ? 18 : 16) * density,
      offsetX: 0,
      offsetY: -2 * density,
      color: scheme === 'night' ? '#66000000' : '#1F181A18',
      type: ShadowType.COLOR,
      fill: false,
    };
  }
  if (kind === 'popover') {
    return {
      radius: (scheme === 'night' ? 14 : 12) * density,
      offsetX: 0,
      offsetY: 3 * density,
      color: scheme === 'night' ? '#66000000' : '#1E181A18',
      type: ShadowType.COLOR,
      fill: false,
    };
  }
  return {
    radius: (scheme === 'night' ? 12 : 10) * density,
    offsetX: 0,
    offsetY: 2 * density,
    color: scheme === 'night' ? '#59000000' : '#1C181A18',
    type: ShadowType.COLOR,
    fill: false,
  };
}

export function readerFloatingHudShadow(
  scheme: string,
  placement: 'top' | 'bottom' = 'top',
  frosted: boolean = false,
): ShadowOptions {
  const observedDensity = readerWindowMetrics().densityPixels;
  const density = Number.isFinite(observedDensity) && observedDensity > 0 ? observedDensity : 1;
  if (frosted) {
    if (placement === 'bottom') {
      return {
        radius: (scheme === 'night' ? 20 : 18) * density,
        offsetX: 0,
        offsetY: -2 * density,
        color: scheme === 'night' ? '#66000000' : '#1F181A18',
        type: ShadowType.COLOR,
        fill: false,
      };
    }
    return {
      radius: (scheme === 'night' ? 16 : 14) * density,
      offsetX: 0,
      offsetY: (scheme === 'night' ? 4 : 3) * density,
      color: scheme === 'night' ? '#59000000' : '#1C181A18',
      type: ShadowType.COLOR,
      fill: false,
    };
  }
  if (placement === 'bottom') {
    return {
      radius: (scheme === 'night' ? 24 : 22) * density,
      offsetX: 0,
      offsetY: -3 * density,
      color: scheme === 'night' ? '#99000000' : '#381A1610',
      type: ShadowType.COLOR,
      fill: false,
    };
  }
  return {
    radius: (scheme === 'night' ? 18 : 16) * density,
    offsetX: 0,
    offsetY: (scheme === 'night' ? 6 : 5) * density,
    color: scheme === 'night' ? '#80000000' : '#291A1610',
    type: ShadowType.COLOR,
    fill: false,
  };
}

export function readerFloatingPlateShadow(scheme: string): ShadowOptions {
  const observedDensity = readerWindowMetrics().densityPixels;
  const density = Number.isFinite(observedDensity) && observedDensity > 0 ? observedDensity : 1;
  return {
    radius: 5 * density,
    offsetX: 0,
    offsetY: 1.5 * density,
    color: scheme === 'night' ? '#40000000' : '#211A1610',
    type: ShadowType.COLOR,
    fill: false,
  };
}

/** Raised chrome keeps its multi-layer geometry in the same surface authority.
 * Canvas blur is px; path/spread/offset coordinates remain logical vp. */
export class ReaderShadowLayerSpec {
  readonly radiusVp: number;
  readonly offsetXVp: number;
  readonly offsetYVp: number;
  readonly spreadVp: number;
  readonly shadowRole: ReaderAppColorRole;
  constructor(radiusVp: number, offsetYVp: number, spreadVp: number, shadowRole: ReaderAppColorRole) {
    this.radiusVp = radiusVp;
    this.offsetXVp = 0;
    this.offsetYVp = offsetYVp;
    this.spreadVp = spreadVp;
    this.shadowRole = shadowRole;
  }
}

export class ReaderRaisedSurfaceSpec {
  readonly canvasOutsetVp: number = 18;
  readonly casterShiftVp: number = 1024;
  // Paint far-to-near; CSS lists the frontmost contact shadow first.
  readonly layers: ReaderShadowLayerSpec[] = [
    new ReaderShadowLayerSpec(CHROME_SHADOW_RADIUS_VP, CHROME_SHADOW_OFFSET_VP, 0, 'app.chrome.raisedShadowAmbient'),
    new ReaderShadowLayerSpec(5, 1, 0, 'app.chrome.raisedShadowNear'),
    // A zero-blur offset casts a second hard outline beside the owner's border.
    // Keep contact depth, with a short falloff at every display density.
    new ReaderShadowLayerSpec(1, 1, 0, 'app.chrome.raisedShadowContact'),
  ];
}
const RAISED_SURFACE_SPEC = new ReaderRaisedSurfaceSpec();
export function readerRaisedSurfaceSpec(): ReaderRaisedSurfaceSpec { return RAISED_SURFACE_SPEC; }

export class ReaderHeaderVeilSpec {
  readonly borderRole: ReaderAppColorRole = 'app.header.veilBorder';
}
const HEADER_VEIL_SPEC = new ReaderHeaderVeilSpec();

export function readerHeaderVeilBorder(scheme: string): string {
  return readerAppColor(HEADER_VEIL_SPEC.borderRole, scheme);
}

export const READER_GLASS_BLUR_VP = 28;
export const READER_HEAVY_GLASS_BLUR_VP = 32;

export function readerFrostedBarMaterial(scheme: string): BackgroundEffectOptions {
  if (scheme === 'night') {
    return {
      radius: 30,
      saturation: 1.2,
      brightness: 1.02,
      color: '#D1242B27',
      policy: BlurStyleActivePolicy.ALWAYS_ACTIVE,
    };
  }
  return {
    radius: 30,
    saturation: 1.2,
    brightness: 1.04,
    color: '#E6FFFDF9',
    policy: BlurStyleActivePolicy.ALWAYS_ACTIVE,
  };
}

export function readerFrostedFloatingButtonMaterial(scheme: string): BackgroundEffectOptions {
  if (scheme === 'night') {
    return { radius: 24, saturation: 1.3, brightness: 1.05, color: '#8C242B27',
      policy: BlurStyleActivePolicy.ALWAYS_ACTIVE };
  }
  return { radius: 24, saturation: 1.35, brightness: 1.06, color: '#80FFFDF9',
    policy: BlurStyleActivePolicy.ALWAYS_ACTIVE };
}

export function readerFrostedFloatingButtonBorder(scheme: string): string {
  // A hairline highlight, not a dark decorative stroke. It reads on both the
  // warm day glass and the near-black night glass without becoming a rim.
  return scheme === 'night' ? '#33FFFFFF' : '#5CFFFFFF';
}

export function readerFrostedFloatingButtonShadow(scheme: string): ShadowOptions {
  const observedDensity = readerWindowMetrics().densityPixels;
  const density = Number.isFinite(observedDensity) && observedDensity > 0 ? observedDensity : 1;
  return {
    radius: (scheme === 'night' ? 14 : 12) * density,
    offsetX: 0,
    offsetY: 4 * density,
    color: scheme === 'night' ? '#47000000' : '#14181A18',
    type: ShadowType.COLOR,
    fill: false,
  };
}

export function readerClassicFloatingSurface(scheme: string): string {
  return readerAppColor('TOK_SURFACE_SOLID', scheme);
}

export function readerFrostedPanelMaterial(scheme: string,
  radius: number = 32): BackgroundEffectOptions {
  if (scheme === 'night') {
    return {
      radius,
      saturation: 1.2,
      brightness: 1.02,
      color: '#D1242B27',
      policy: BlurStyleActivePolicy.ALWAYS_ACTIVE,
    };
  }
  return {
    radius,
    saturation: 1.2,
    brightness: 1.04,
    color: '#E6FFFDF9',
    policy: BlurStyleActivePolicy.ALWAYS_ACTIVE,
  };
}

export function readerFrostedSheetMaterial(scheme: string): BackgroundEffectOptions {
  if (scheme === 'night') {
    return {
      radius: 32,
      saturation: 1.15,
      brightness: 1.0,
      color: '#F2222824',
      policy: BlurStyleActivePolicy.ALWAYS_ACTIVE,
    };
  }
  return {
    radius: 32,
    saturation: 1.18,
    brightness: 1.0,
    color: '#F2FFFDF9',
    policy: BlurStyleActivePolicy.ALWAYS_ACTIVE,
  };
}

export function readerFrostedSheetBorder(scheme: string): string {
  return scheme === 'night' ? '#24FFFFFF' : '#1A1E2421';
}

export function readerFrostedTopBarBorder(scheme: string): string {
  return scheme === 'night' ? '#30FFFFFF' : '#E6FFFFFF';
}

export function readerFrostedTopBarOutline(scheme: string): string {
  return scheme === 'night' ? '#24FFFFFF' : '#161E2421';
}

export type ReaderFrostedInnerSurfaceKind = 'card' | 'elevated' | 'emphasis' | 'soft' | 'navBar' | 'navPill' | 'navPillBorder' | 'sheetGroup' | 'contentSheet';

export function readerFrostedInnerSurfaceColor(kind: ReaderFrostedInnerSurfaceKind, scheme: string): string {
  if (scheme === 'night') {
    if (kind === 'elevated') return '#EB272D28';
    if (kind === 'emphasis') return '#DB292F2A';
    if (kind === 'soft') return '#CC1C201D';
    if (kind === 'navBar') return '#E6272D28';
    if (kind === 'navPill') return '#2E7BB094';
    if (kind === 'navPillBorder') return '#427BB094';
    if (kind === 'sheetGroup') return '#FF2B322E';
    if (kind === 'contentSheet') return '#FF2A312D';
    return '#DB272D28';
  }
  if (kind === 'elevated') return '#EDFFFCF8';
  if (kind === 'emphasis') return '#C7FBF6EE';
  if (kind === 'soft') return '#8FEEE6DB';
  if (kind === 'navBar') return '#EBFFFCF8';
  if (kind === 'navPill') return '#1A1F3D31';
  if (kind === 'navPillBorder') return '#241F3D31';
  if (kind === 'sheetGroup') return '#FFFFFFFF';
  if (kind === 'contentSheet') return '#FFFFFFFF';
  return '#EBFFFCF8';
}
const READER_BOTTOM_SHEET_RADIUS_VP = 24;
const READER_BOTTOM_SHEET_MAX_WIDTH = 390;
const READER_BOTTOM_SHEET_COMPACT_VIEWPORT_WIDTH = 380;
const READER_BOTTOM_SHEET_SIDE_INSET = 20;
const READER_BOTTOM_SHEET_COMPACT_SIDE_INSET = TOK_SCREEN_INSET;
const READER_DRAWER_GRIP_WIDTH = 40;
const READER_DRAWER_GRIP_HEIGHT = 5;
const READER_DRAWER_GRIP_TOP = 12;
const READER_DRAWER_GRIP_BOTTOM = 8;
const READER_DRAWER_HEADING_HEIGHT = 44;
const READER_DRAWER_CLOSE_ICON_SIZE = 22;
const READER_DRAWER_TITLE_FONT_WEIGHT = 700;
const READER_DRAWER_TITLE_FONT_SIZE = 24;
const READER_DRAWER_TITLE_LINE_HEIGHT = 32;
const READER_ACTION_ROW_HEIGHT = 50;
const READER_ACTION_ROW_PADDING_Y = 4;
const READER_ACTION_ROW_GAP = 12;
const READER_ACTION_LABEL_FONT_SIZE = 14;
const READER_ACTION_LABEL_LINE_HEIGHT = 20;
const READER_ACTION_SECONDARY_FONT_SIZE = 12;
const READER_ACTION_SECONDARY_LINE_HEIGHT = 18;

/** Actual drawer frames, including the selected source drawer. Owners supply
 * measured geometry and safe insets; the existing bounded surface paints it. */
export type DrawerSpecId = 'reader-action-sheet' | 'source-switch-drawer';
export class DrawerSurfaceSpec {
  readonly maxWidth: number = READER_BOTTOM_SHEET_MAX_WIDTH;
  readonly cornerRadius: number = READER_BOTTOM_SHEET_RADIUS_VP;
  readonly surfaceRole: ReaderAppColorRole = 'app.surface.glassHeavy';
  readonly lineRole: ReaderAppColorRole = 'app.border.menu';
  readonly edgeHighlightRole: ReaderAppColorRole = 'app.border.modalHighlight';
  readonly edgeWidth: number = 1;
  readonly elevation: ReaderSurfaceElevationKind = 'sheet';
  readonly scrimRole: ReaderAppColorRole = 'TOK_SS_DRAWER_SCRIM';
  readonly inkRole: ReaderAppColorRole = 'TOK_INK';
  readonly minimumContentHeight: number = 0;
  readonly contentInset: number = READER_BOTTOM_SHEET_SIDE_INSET;
  readonly sideContentInset: number = READER_BOTTOM_SHEET_SIDE_INSET;
  readonly compactSideContentInset: number = READER_BOTTOM_SHEET_COMPACT_SIDE_INSET;
  readonly compactViewportWidth: number = READER_BOTTOM_SHEET_COMPACT_VIEWPORT_WIDTH;
  readonly handleWidth: number = READER_DRAWER_GRIP_WIDTH;
  readonly handleHeight: number = READER_DRAWER_GRIP_HEIGHT;
  readonly handleTop: number = READER_DRAWER_GRIP_TOP;
  readonly handleBottom: number = READER_DRAWER_GRIP_BOTTOM;
  readonly handleZone: number = READER_DRAWER_GRIP_TOP + READER_DRAWER_GRIP_HEIGHT + READER_DRAWER_GRIP_BOTTOM;
  readonly closeSize: number = 44;
  readonly closeIcon: number = READER_DRAWER_CLOSE_ICON_SIZE;
  readonly closeTop: number = 0;
  readonly closeRight: number = 0;
  readonly titleFontFamily: string = 'ReaderNotoSansSCUIBold';
  readonly titleFontWeight: number = READER_DRAWER_TITLE_FONT_WEIGHT;
  readonly titleFontSize: number = READER_DRAWER_TITLE_FONT_SIZE;
  readonly titleLineHeight: number = READER_DRAWER_TITLE_LINE_HEIGHT;
  readonly titleMinFontScale: number = 0;
  get titleMaxFontScale(): number {
    const scale = readerWindowMetrics().systemFontScale;
    return Number.isFinite(scale) && scale > 1 ? scale : 1;
  }
  readonly titleHeight: number = READER_DRAWER_HEADING_HEIGHT;
  readonly titleBottom: number = 0;
  readonly sideTitleFontFamily: string = 'ReaderNotoSansSCUIBold';
  readonly sideTitleFontWeight: number = READER_DRAWER_TITLE_FONT_WEIGHT;
  readonly sideTitleFontSize: number = READER_DRAWER_TITLE_FONT_SIZE;
  readonly sideTitleLineHeight: number = READER_DRAWER_TITLE_LINE_HEIGHT;
  readonly sideHeaderHeight: number = READER_DRAWER_HEADING_HEIGHT + READER_DRAWER_GRIP_TOP + READER_DRAWER_GRIP_BOTTOM;
  readonly sideHeaderBottom: number = 0;
  readonly handleRole: ReaderAppColorRole = 'TOK_SS_DRAWER_HANDLE';
  constructor(_id: DrawerSpecId) {}
}
const DRAWER_SPECS: Record<DrawerSpecId, DrawerSurfaceSpec> = {
  'reader-action-sheet': new DrawerSurfaceSpec('reader-action-sheet'),
  'source-switch-drawer': new DrawerSurfaceSpec('source-switch-drawer'),
};
export function resolveDrawerSpec(id: DrawerSpecId): DrawerSurfaceSpec { return DRAWER_SPECS[id]; }

/**
 * Finite dialog surface specs. Data-only registry; the surface component
 * resolves one entry by id, so a shared-spec change propagates to every
 * consumer while a per-variant change stays scoped. Visual values are owned
 * here, not re-derived by callers.
 */
export type DialogSpecId =
  'source-group-editor' |
  'source-batch-confirm' |
  'source-subscription-transfer' |
  'rules-subscription-preview' |
  'book-removal' |
  'json-import' |
  'shelf-group' |
  'local-import' |
  'download-confirmation';

export type DialogHeaderFontFamily = 'ReaderNotoSansSCUIBold';

/**
 * cap        — the surface column width is clamped to maxWidth (native modal).
 * inset      — the surface column fills the host overlay and the host applies
 *              the resolved left/right gaps as padding, so content may sit
 *              wider than maxWidth while the visual frame stays centered.
 * card-inset — the surface column width is the resolved card width
 *              (min(maxWidth, container - 2*edgeGap)); the host overlay
 *              positions it without owning any gap padding.
 * A widthPercent > 0 replaces the cap/inset resolution with a plain percentage
 * of the host width (legacy hand-drawn overlays; prefer cap/inset for new
 * surfaces).
 */
export type DialogFrameMode = 'cap' | 'inset' | 'card-inset';

/** row — actions laid out horizontally with layoutWeight; stack — full-width
 * primary actions stacked vertically. */
export type DialogActionsLayout = 'row' | 'stack';

/** Named ArkTS contract for registry entries. ArkTS rejects inline object
 * literal type declarations in constructor parameters, while a named
 * interface keeps the data-only registry readable and compiler-safe. */
export interface DialogSurfaceSpecInit {
  maxWidth: number;
  edgeGap: number;
  widthPercent: number;
  frameMode: DialogFrameMode;
  usesKeyboardSafeArea: boolean;
  padding: number;
  borderRadius: number;
  backgroundRole: ReaderAppColorRole;
  hasShadow: boolean;
  hasBorder: boolean;
  headerFontSize: number;
  headerFontFamily: DialogHeaderFontFamily;
  headerTextAlign: TextAlign;
  headerLineHeight: number;
  headerGap: number;
  bodyActionsGap: number;
  bodyActionsOwnMargin: number;
  actionsLayout: DialogActionsLayout;
  actionHeight: number;
  actionBorderRadius: number;
  actionUsesPressFeedback: boolean;
  actionExtendsTouchRegion: boolean;
  actionPrimarySurfaceRole: ReaderAppColorRole;
  actionPrimaryLabelRole: ReaderAppColorRole;
}

export class DialogSurfaceSpec {
  readonly headerFontWeight: number = 700;
  readonly maxWidth: number;
  readonly edgeGap: number;
  readonly widthPercent: number;
  readonly frameMode: DialogFrameMode;
  readonly usesKeyboardSafeArea: boolean;
  readonly padding: number;
  readonly borderRadius: number;
  readonly backgroundRole: ReaderAppColorRole;
  readonly hasShadow: boolean;
  readonly hasBorder: boolean;
  readonly headerFontSize: number;
  readonly headerFontFamily: DialogHeaderFontFamily;
  readonly headerTextAlign: TextAlign;
  readonly headerLineHeight: number;
  readonly headerGap: number;
  readonly bodyActionsGap: number;
  readonly bodyActionsOwnMargin: number;
  readonly actionsLayout: DialogActionsLayout;
  readonly actionHeight: number;
  readonly actionBorderRadius: number;
  readonly actionUsesPressFeedback: boolean;
  readonly actionExtendsTouchRegion: boolean;
  readonly actionPrimarySurfaceRole: ReaderAppColorRole;
  readonly actionPrimaryLabelRole: ReaderAppColorRole;

  constructor(init: DialogSurfaceSpecInit) {
    this.maxWidth = init.maxWidth;
    this.edgeGap = init.edgeGap;
    this.widthPercent = init.widthPercent;
    this.frameMode = init.frameMode;
    this.usesKeyboardSafeArea = init.usesKeyboardSafeArea;
    this.padding = init.padding;
    this.borderRadius = init.borderRadius;
    this.backgroundRole = init.backgroundRole;
    this.hasShadow = init.hasShadow;
    this.hasBorder = init.hasBorder;
    this.headerFontSize = init.headerFontSize;
    this.headerFontFamily = init.headerFontFamily;
    this.headerTextAlign = init.headerTextAlign;
    this.headerLineHeight = init.headerLineHeight;
    this.headerGap = init.headerGap;
    this.bodyActionsGap = init.bodyActionsGap;
    this.bodyActionsOwnMargin = init.bodyActionsOwnMargin;
    this.actionsLayout = init.actionsLayout;
    this.actionHeight = init.actionHeight;
    this.actionBorderRadius = init.actionBorderRadius;
    this.actionUsesPressFeedback = init.actionUsesPressFeedback;
    this.actionExtendsTouchRegion = init.actionExtendsTouchRegion;
    this.actionPrimarySurfaceRole = init.actionPrimarySurfaceRole;
    this.actionPrimaryLabelRole = init.actionPrimaryLabelRole;
  }
}

const DIALOG_RADIUS = 22;
const DIALOG_ACTION_RADIUS = 999;

function createSourceDialogSpec(): DialogSurfaceSpec {
  return new DialogSurfaceSpec({
    maxWidth: 392, edgeGap: 16, widthPercent: 0, frameMode: 'card-inset', usesKeyboardSafeArea: true,
    padding: 19, borderRadius: DIALOG_RADIUS,
    backgroundRole: 'TOK_SURFACE_ELEVATED', hasShadow: true, hasBorder: true,
    headerFontSize: 17, headerFontFamily: 'ReaderNotoSansSCUIBold', headerTextAlign: TextAlign.Start,
    headerLineHeight: 24, headerGap: 9, bodyActionsGap: 10, bodyActionsOwnMargin: 0,
    actionsLayout: 'row', actionHeight: 44, actionBorderRadius: DIALOG_ACTION_RADIUS, actionUsesPressFeedback: true,
    actionExtendsTouchRegion: false,
    actionPrimarySurfaceRole: 'app.sourceUi.primary', actionPrimaryLabelRole: 'app.sourceUi.onPrimary',
  });
}

// Confirmation and form owners retain focus, keyboard bounds and admission.
const DIALOG_SPECS: Record<DialogSpecId, DialogSurfaceSpec> = {
  'source-group-editor': createSourceDialogSpec(),
  'source-batch-confirm': createSourceDialogSpec(),
  'source-subscription-transfer': createSourceDialogSpec(),
  'rules-subscription-preview': createSourceDialogSpec(),
  'download-confirmation': new DialogSurfaceSpec({
    maxWidth: 306, edgeGap: 24, widthPercent: 0, frameMode: 'cap', usesKeyboardSafeArea: false,
    padding: 19, borderRadius: DIALOG_RADIUS,
    backgroundRole: 'TOK_SURFACE_ELEVATED', hasShadow: false, hasBorder: true,
    headerFontSize: 18, headerFontFamily: 'ReaderNotoSansSCUIBold', headerTextAlign: TextAlign.Start,
    headerLineHeight: 26, headerGap: 0, bodyActionsGap: 0, bodyActionsOwnMargin: 0,
    actionsLayout: 'row', actionHeight: 44, actionBorderRadius: DIALOG_ACTION_RADIUS, actionUsesPressFeedback: true,
    actionExtendsTouchRegion: false,
    actionPrimarySurfaceRole: 'TOK_PRIMARY_DARK', actionPrimaryLabelRole: 'TOK_ON_PRIMARY',
  }),
  'book-removal': new DialogSurfaceSpec({
    maxWidth: 318, edgeGap: 20, widthPercent: 0, frameMode: 'cap', usesKeyboardSafeArea: false,
    padding: 19, borderRadius: DIALOG_RADIUS,
    backgroundRole: 'TOK_SURFACE_ELEVATED', hasShadow: true, hasBorder: true,
    headerFontSize: 18, headerFontFamily: 'ReaderNotoSansSCUIBold', headerTextAlign: TextAlign.Center,
    headerLineHeight: 26, headerGap: 10, bodyActionsGap: 20, bodyActionsOwnMargin: 0,
    actionsLayout: 'row', actionHeight: 44, actionBorderRadius: DIALOG_ACTION_RADIUS, actionUsesPressFeedback: true,
    actionExtendsTouchRegion: false,
    actionPrimarySurfaceRole: 'TOK_PRIMARY_DARK', actionPrimaryLabelRole: 'TOK_ON_PRIMARY',
  }),
  'json-import': new DialogSurfaceSpec({
    maxWidth: 344, edgeGap: 16, widthPercent: 0, frameMode: 'card-inset', usesKeyboardSafeArea: true,
    padding: 19, borderRadius: DIALOG_RADIUS,
    backgroundRole: 'TOK_SURFACE_ELEVATED', hasShadow: true, hasBorder: true,
    headerFontSize: 18, headerFontFamily: 'ReaderNotoSansSCUIBold', headerTextAlign: TextAlign.Start,
    headerLineHeight: 26, headerGap: 12, bodyActionsGap: 12, bodyActionsOwnMargin: 0,
    actionsLayout: 'row', actionHeight: 44, actionBorderRadius: DIALOG_ACTION_RADIUS, actionUsesPressFeedback: true,
    actionExtendsTouchRegion: false,
    actionPrimarySurfaceRole: 'TOK_PRIMARY_DARK', actionPrimaryLabelRole: 'TOK_ON_PRIMARY',
  }),
  'shelf-group': new DialogSurfaceSpec({
    maxWidth: 332, edgeGap: 16, widthPercent: 0, frameMode: 'card-inset', usesKeyboardSafeArea: true,
    padding: 19, borderRadius: DIALOG_RADIUS,
    backgroundRole: 'TOK_SURFACE_ELEVATED', hasShadow: true, hasBorder: true,
    headerFontSize: 18, headerFontFamily: 'ReaderNotoSansSCUIBold', headerTextAlign: TextAlign.Start,
    headerLineHeight: 26, headerGap: 4, bodyActionsGap: 16, bodyActionsOwnMargin: 0,
    actionsLayout: 'row', actionHeight: 44, actionBorderRadius: DIALOG_ACTION_RADIUS, actionUsesPressFeedback: true,
    actionExtendsTouchRegion: false,
    actionPrimarySurfaceRole: 'TOK_PRIMARY_DARK', actionPrimaryLabelRole: 'TOK_ON_PRIMARY',
  }),
  'local-import': new DialogSurfaceSpec({
    maxWidth: 344, edgeGap: 16, widthPercent: 0, frameMode: 'card-inset', usesKeyboardSafeArea: true,
    padding: 19, borderRadius: DIALOG_RADIUS,
    backgroundRole: 'TOK_SURFACE_ELEVATED', hasShadow: true, hasBorder: true,
    headerFontSize: 18, headerFontFamily: 'ReaderNotoSansSCUIBold', headerTextAlign: TextAlign.Start,
    headerLineHeight: 26, headerGap: 14, bodyActionsGap: 16, bodyActionsOwnMargin: 0,
    actionsLayout: 'row', actionHeight: 44, actionBorderRadius: DIALOG_ACTION_RADIUS, actionUsesPressFeedback: true,
    actionExtendsTouchRegion: false,
    actionPrimarySurfaceRole: 'TOK_PRIMARY_DARK', actionPrimaryLabelRole: 'TOK_ON_PRIMARY',
  }),
};

export function resolveDialogSpec(id: DialogSpecId): DialogSurfaceSpec {
  return DIALOG_SPECS[id];
}

/**
 * Finite bottom-sheet surface specs. The host continues to own presentation
 * and width; the sheet content reads one shared contract for its measured
 * frame, handle, title and action rows.
 */
export type SheetSpecId = 'bookshelf-book-action' | 'search-result-filter' | 'search-task-status' | 'download-sheet' | 'settings-select' | 'source-v9-check';

export interface SheetSurfaceSpecOptions {
  readonly compactHeader?: boolean;
  readonly maxWidth?: number;
  readonly horizontalInset?: number;
  readonly titleInset?: number;
  readonly titleBottom?: number;
  readonly contentBottom?: number;
  readonly hostBackgroundRole?: ReaderAppColorRole;
  readonly hostBorderRole?: ReaderAppColorRole;
}

/** One opaque frame and safe bottom, with naturally measured content. */
export class SheetSurfaceSpec {
  readonly maxWidth: number = READER_BOTTOM_SHEET_MAX_WIDTH;
  readonly horizontalInset: number = READER_BOTTOM_SHEET_SIDE_INSET;
  readonly handleWidth: number = READER_DRAWER_GRIP_WIDTH;
  readonly handleHeight: number = READER_DRAWER_GRIP_HEIGHT;
  readonly handleTop: number = READER_DRAWER_GRIP_TOP;
  readonly handleBottom: number = READER_DRAWER_GRIP_BOTTOM;
  readonly titleInset: number = READER_BOTTOM_SHEET_SIDE_INSET;
  readonly titleHeight: number = READER_DRAWER_HEADING_HEIGHT;
  readonly titleBottom: number = 0;
  readonly titleFontFamily: string = 'ReaderNotoSansSCUIBold';
  readonly titleFontWeight: number = READER_DRAWER_TITLE_FONT_WEIGHT;
  readonly titleFontSize: number = READER_DRAWER_TITLE_FONT_SIZE;
  readonly titleLineHeight: number = READER_DRAWER_TITLE_LINE_HEIGHT;
  readonly contentBottom: number = READER_BOTTOM_SHEET_SIDE_INSET;
  readonly borderRadius: number = READER_BOTTOM_SHEET_RADIUS_VP;
  readonly handleRole: ReaderAppColorRole = 'TOK_SS_DRAWER_HANDLE';
  readonly titleRole: ReaderAppColorRole = 'TOK_INK';
  readonly hostBackgroundRole: ReaderAppColorRole = 'app.bookshelf.sheetSurface';
  readonly hostMaskRole: ReaderAppColorRole = 'TOK_SS_DRAWER_SCRIM';
  readonly hostElevation: ReaderSurfaceElevationKind = 'sheet';
  readonly hostBorderWidth: number = 1;
  readonly hostBorderRole: ReaderAppColorRole = 'app.border.modalHighlight';
  readonly compactHeader: boolean = false;
  readonly closeSize: number = 44;
  readonly closeIcon: number = 18;
  readonly titleGap: number = 8;

  constructor(compactHeader: boolean = false, options?: SheetSurfaceSpecOptions) {
    this.compactHeader = options?.compactHeader ?? compactHeader;
    if (this.compactHeader) {
      this.handleWidth = 34; this.handleHeight = 4;
      this.handleTop = 10; this.handleBottom = 7;
      this.titleHeight = 44; this.titleBottom = 12;
      this.titleFontFamily = 'ReaderNotoSansSCUIMedium';
      this.titleFontWeight = 500; this.titleFontSize = 16; this.titleLineHeight = 24;
    }
    if (options?.maxWidth !== undefined) this.maxWidth = options.maxWidth;
    if (options?.horizontalInset !== undefined) this.horizontalInset = options.horizontalInset;
    if (options?.titleInset !== undefined) this.titleInset = options.titleInset;
    else if (options?.horizontalInset !== undefined) this.titleInset = options.horizontalInset;
    if (options?.titleBottom !== undefined) this.titleBottom = options.titleBottom;
    if (options?.contentBottom !== undefined) this.contentBottom = options.contentBottom;
    if (options?.hostBackgroundRole !== undefined) this.hostBackgroundRole = options.hostBackgroundRole;
    if (options?.hostBorderRole !== undefined) this.hostBorderRole = options.hostBorderRole;
  }
}

const SHEET_SPECS: Record<SheetSpecId, SheetSurfaceSpec> = {
  'bookshelf-book-action': new SheetSurfaceSpec(),
  'search-result-filter': new SheetSurfaceSpec(true),
  'search-task-status': new SheetSurfaceSpec(true),
  'download-sheet': new SheetSurfaceSpec(true, {
    maxWidth: TOK_CONTENT_MAX_W_TABLET,
    horizontalInset: TOK_SCREEN_INSET,
    contentBottom: TOK_SCREEN_INSET,
    hostBackgroundRole: 'app.surface.menuSolid',
  }),
  'settings-select': new SheetSurfaceSpec(true, {
    maxWidth: READER_BOTTOM_SHEET_MAX_WIDTH,
    horizontalInset: 14,
    contentBottom: 20,
    hostBackgroundRole: 'app.surface.sheetBacking',
    hostBorderRole: 'app.border.sheetTopSubtle',
  }),
  'source-v9-check': new SheetSurfaceSpec(true, {
    maxWidth: READER_BOTTOM_SHEET_MAX_WIDTH,
    horizontalInset: 20,
    titleInset: 20,
    titleBottom: 0,
    contentBottom: 16,
  }),
};

export function resolveSheetSpec(id: SheetSpecId): SheetSurfaceSpec {
  return SHEET_SPECS[id];
}

/** Shared content-only action-sheet recipes. Hosts still own the scrim,
 * placement and dismissal; these values keep row rhythm identical across
 * reading, bookshelf and future download action surfaces. */
export type ActionSheetSpecId = 'grouped' | 'quick' | 'bookshelf';

/** All action-sheet owners share one finite row recipe. Variant names keep
 * existing business API compatibility; none selects a different appearance. */
export class ActionSheetSurfaceSpec {
  readonly regularFontFamily: string = 'ReaderNotoSansSCUIRegular';
  readonly regularFontWeight: number = 400;
  readonly labelFontFamily: string = 'ReaderNotoSansSCUIMedium';
  readonly labelFontWeight: number = 500;
  readonly inkRole: ReaderAppColorRole = 'TOK_INK';
  readonly mutedRole: ReaderAppColorRole = 'TOK_MUTED';
  readonly dangerRole: ReaderAppColorRole = 'app.action.destructive';
  readonly lineRole: ReaderAppColorRole = 'TOK_ROW_DIVIDER';
  readonly groupRole: ReaderAppColorRole = 'TOK_SS_WINDOW_BG';
  readonly iconContainer: number = 36;
  readonly iconRadius: number = 14;
  readonly rowHeight: number = READER_ACTION_ROW_HEIGHT;
  readonly rowPaddingY: number = READER_ACTION_ROW_PADDING_Y;
  readonly rowGap: number = READER_ACTION_ROW_GAP;
  readonly rowInsetLeft: number = 0;
  readonly rowInsetRight: number = 0;
  readonly labelFontSize: number = READER_ACTION_LABEL_FONT_SIZE;
  readonly labelLineHeight: number = READER_ACTION_LABEL_LINE_HEIGHT;
  readonly secondaryFontSize: number = READER_ACTION_SECONDARY_FONT_SIZE;
  readonly secondaryLineHeight: number = READER_ACTION_SECONDARY_LINE_HEIGHT;
  readonly trailingFontSize: number = READER_ACTION_SECONDARY_FONT_SIZE;
  readonly trailingLineHeight: number = READER_ACTION_SECONDARY_LINE_HEIGHT;
  readonly iconSize: number = 22;
  readonly chevronSize: number = 14;
  readonly dividerHeight: number = 0.5;
  readonly dividerInset: number = 48;
}
const ACTION_SHEET_SPEC: ActionSheetSurfaceSpec = new ActionSheetSurfaceSpec();
export function resolveActionSheetSpec(_id: ActionSheetSpecId): ActionSheetSurfaceSpec {
  return ACTION_SHEET_SPEC;
}

/**
 * Menu/popup surfaces use the same data-only registry as dialogs. The
 * consumer keeps labels, icons, enabled state and callbacks; this contract
 * owns frame geometry, touch rows and visual roles.
 */
export type PopupSpecId = 'reader-more-menu' | 'source-v9-more-menu' | 'source-switch-window' | 'tts-config-manager' | 'tts-config-picker' | 'settings-select-tablet';

export interface PopupSurfaceSpecInit {
  height: number;
  width: number;
  pointerWidth: number;
  pointerHeight: number;
  actionHeight: number;
  actionCount: number;
  trailingExtension: number;
  anchorOverlap: number;
  borderWidth: number;
  borderRadius: number;
  shadowRadius: number;
  shadowOffsetY: number;
  actionPaddingLeft: number;
  actionPaddingRight: number;
  actionIconSize: number;
  actionIconGap?: number;
  dividerInset: number;
  dividerHeight: number;
  pointerPoints: Array<Array<number>>;
  surfaceBackgroundRole: ReaderAppColorRole;
  surfaceBorderRole: ReaderAppColorRole;
  surfaceShadowRole: ReaderAppColorRole;
  pointerFillRole: ReaderAppColorRole;
  pointerStrokeRole: ReaderAppColorRole;
  actionTextRole: ReaderAppColorRole;
  dividerRole: ReaderAppColorRole;
  actionFontFamily: string;
  actionFontSize: number;
  actionLineHeight: number;
}

export class PopupSurfaceSpec {
  readonly actionFontWeight: number = 500;
  readonly height: number;
  readonly width: number;
  readonly pointerWidth: number;
  readonly pointerHeight: number;
  readonly actionHeight: number;
  readonly actionCount: number;
  readonly trailingExtension: number;
  readonly anchorOverlap: number;
  readonly borderWidth: number;
  readonly borderRadius: number;
  readonly shadowRadius: number;
  readonly shadowOffsetY: number;
  readonly actionPaddingLeft: number;
  readonly actionPaddingRight: number;
  readonly actionIconSize: number;
  readonly actionIconGap: number;
  readonly dividerInset: number;
  readonly dividerHeight: number;
  readonly pointerPoints: Array<Array<number>>;
  readonly surfaceBackgroundRole: ReaderAppColorRole;
  readonly surfaceBorderRole: ReaderAppColorRole;
  readonly surfaceShadowRole: ReaderAppColorRole;
  readonly pointerFillRole: ReaderAppColorRole;
  readonly pointerStrokeRole: ReaderAppColorRole;
  readonly actionTextRole: ReaderAppColorRole;
  readonly dividerRole: ReaderAppColorRole;
  readonly actionFontFamily: string;
  readonly actionFontSize: number;
  readonly actionLineHeight: number;

  constructor(init: PopupSurfaceSpecInit) {
    this.height = init.height;
    this.width = init.width;
    this.pointerWidth = init.pointerWidth;
    this.pointerHeight = init.pointerHeight;
    this.actionHeight = init.actionHeight;
    this.actionCount = init.actionCount;
    this.trailingExtension = init.trailingExtension;
    this.anchorOverlap = init.anchorOverlap;
    this.borderWidth = init.borderWidth;
    this.borderRadius = init.borderRadius;
    this.shadowRadius = init.shadowRadius;
    this.shadowOffsetY = init.shadowOffsetY;
    this.actionPaddingLeft = init.actionPaddingLeft;
    this.actionPaddingRight = init.actionPaddingRight;
    this.actionIconSize = init.actionIconSize;
    this.actionIconGap = init.actionIconGap ?? 16;
    this.dividerInset = init.dividerInset;
    this.dividerHeight = init.dividerHeight;
    this.pointerPoints = init.pointerPoints;
    this.surfaceBackgroundRole = init.surfaceBackgroundRole;
    this.surfaceBorderRole = init.surfaceBorderRole;
    this.surfaceShadowRole = init.surfaceShadowRole;
    this.pointerFillRole = init.pointerFillRole;
    this.pointerStrokeRole = init.pointerStrokeRole;
    this.actionTextRole = init.actionTextRole;
    this.dividerRole = init.dividerRole;
    this.actionFontFamily = init.actionFontFamily;
    this.actionFontSize = init.actionFontSize;
    this.actionLineHeight = init.actionLineHeight;
  }

  get actionsHeight(): number {
    return this.actionHeight * this.actionCount;
  }

  get expandedHeight(): number {
    return this.pointerHeight + this.actionsHeight;
  }

  get collapsedHeight(): number {
    return this.pointerHeight + this.actionHeight;
  }

  /** Authored row height plus the enlarged line box, so labels keep their
   * original padding instead of being clipped by the fixed popup frame. */
  actionHeightFor(fontScale: number): number {
    const scale = Number.isFinite(fontScale) && fontScale > 0 ? Math.max(1, fontScale) : 1;
    return Math.ceil(this.actionHeight + this.actionLineHeight * Math.max(0, scale - 1));
  }

  expandedHeightFor(fontScale: number): number {
    return this.pointerHeight + this.actionHeightFor(fontScale) * this.actionCount;
  }

  collapsedHeightFor(fontScale: number): number {
    return this.pointerHeight + this.actionHeightFor(fontScale);
  }
}

function anchoredMoreMenuSpec(width: number, actionCount: number, actionIconSize: number): PopupSurfaceSpec {
  return new PopupSurfaceSpec({
    height: 0,
    width, pointerWidth: 24, pointerHeight: 12,
    actionHeight: 50, actionCount,
    trailingExtension: 11, anchorOverlap: 5,
    borderWidth: 1, borderRadius: 16,
    shadowRadius: 28, shadowOffsetY: 10,
    actionPaddingLeft: 18, actionPaddingRight: 18,
    actionIconSize, dividerInset: 16, dividerHeight: 1,
    pointerPoints: [[0, 12], [12, 0], [24, 12]],
    surfaceBackgroundRole: 'app.surface.menuSolid',
    surfaceBorderRole: 'app.border.menu',
    surfaceShadowRole: 'app.shadow.menu',
    pointerFillRole: 'app.surface.menuSolid',
    pointerStrokeRole: 'app.border.menu',
    actionTextRole: 'TOK_INK',
    dividerRole: 'app.border.menuDivider',
    actionFontFamily: 'ReaderNotoSansSCUIMedium', actionFontSize: 15, actionLineHeight: 22,
  });
}

function sourceV9MoreMenuSpec(): PopupSurfaceSpec {
  return new PopupSurfaceSpec({
    height: 0,
    width: 176, pointerWidth: 0, pointerHeight: 0,
    actionHeight: 42, actionCount: 4,
    trailingExtension: 8, anchorOverlap: 0,
    borderWidth: 1, borderRadius: 14,
    shadowRadius: 24, shadowOffsetY: 8,
    actionPaddingLeft: 14, actionPaddingRight: 14,
    actionIconSize: 16, actionIconGap: 10, dividerInset: 14, dividerHeight: 1,
    pointerPoints: [],
    surfaceBackgroundRole: 'app.surface.menuSolid',
    surfaceBorderRole: 'app.border.menu',
    surfaceShadowRole: 'app.shadow.menu',
    pointerFillRole: 'app.surface.menuSolid',
    pointerStrokeRole: 'app.border.menu',
    actionTextRole: 'TOK_INK',
    dividerRole: 'app.border.menuDivider',
    actionFontFamily: 'ReaderNotoSansSCUIMedium', actionFontSize: 14, actionLineHeight: 20,
  });
}

const POPUP_SPECS: Record<PopupSpecId, PopupSurfaceSpec> = {
  'reader-more-menu': anchoredMoreMenuSpec(176, 3, 0),
  'source-v9-more-menu': sourceV9MoreMenuSpec(),
  // Source-switch window: the content state machine remains in the consumer;
  // this entry owns the finite outer frame used by phone and tablet hosts.
  'source-switch-window': new PopupSurfaceSpec({
    height: 385,
    width: 300, pointerWidth: 0, pointerHeight: 0,
    actionHeight: 0, actionCount: 0,
    trailingExtension: 0, anchorOverlap: 0,
    borderWidth: 1, borderRadius: 20,
    shadowRadius: 0, shadowOffsetY: 0,
    actionPaddingLeft: 0, actionPaddingRight: 0,
    actionIconSize: 0, dividerInset: 0, dividerHeight: 0,
    pointerPoints: [],
    surfaceBackgroundRole: 'TOK_SS_WINDOW_BG',
    surfaceBorderRole: 'TOK_SS_WINDOW_BORDER',
    surfaceShadowRole: 'TOK_SS_WINDOW_BORDER',
    pointerFillRole: 'TOK_SS_WINDOW_BG',
    pointerStrokeRole: 'TOK_SS_WINDOW_BORDER',
    actionTextRole: 'TOK_MUTED',
    dividerRole: 'TOK_SS_WINDOW_BORDER',
    actionFontFamily: 'ReaderNotoSansSCUIRegular', actionFontSize: 0, actionLineHeight: 0,
  }),
  // TTS manager content-cover card. The form remains owned by the TTS
  // consumer; this finite entry owns only the existing modal frame geometry
  // and visual roles so the host does not repeat its panel contract.
  'tts-config-manager': new PopupSurfaceSpec({
    height: 0, width: 364, pointerWidth: 0, pointerHeight: 0,
    actionHeight: 0, actionCount: 0,
    trailingExtension: 0, anchorOverlap: 0,
    borderWidth: 0.5, borderRadius: 22,
    shadowRadius: 48, shadowOffsetY: 18,
    actionPaddingLeft: 0, actionPaddingRight: 0,
    actionIconSize: 0, dividerInset: 0, dividerHeight: 0,
    pointerPoints: [],
    surfaceBackgroundRole: 'app.surface.readerConfig',
    surfaceBorderRole: 'app.border.readerConfig',
    surfaceShadowRole: 'app.shadow.readerConfig',
    pointerFillRole: 'app.surface.readerConfig',
    pointerStrokeRole: 'app.border.readerConfig',
    actionTextRole: 'TOK_TTS_INK', dividerRole: 'app.border.readerConfig',
    actionFontFamily: 'ReaderNotoSansSCUIRegular', actionFontSize: 0, actionLineHeight: 0,
  }),
  // Reader picker keeps its dedicated material and legacy physical shadow;
  // the bounded renderer does not maintain a second private geometry tuple.
  'tts-config-picker': new PopupSurfaceSpec({
    height: 0, width: 364, pointerWidth: 0, pointerHeight: 0,
    actionHeight: 0, actionCount: 0,
    trailingExtension: 0, anchorOverlap: 0,
    borderWidth: 0.5, borderRadius: 14,
    shadowRadius: 36, shadowOffsetY: 14,
    actionPaddingLeft: 0, actionPaddingRight: 0,
    actionIconSize: 0, dividerInset: 0, dividerHeight: 0,
    pointerPoints: [],
    surfaceBackgroundRole: 'app.surface.readerConfig',
    surfaceBorderRole: 'app.border.readerConfig',
    surfaceShadowRole: 'app.shadow.readerConfigSecondary',
    pointerFillRole: 'app.surface.readerConfig',
    pointerStrokeRole: 'app.border.readerConfig',
    actionTextRole: 'TOK_TTS_INK', dividerRole: 'app.border.readerConfig',
    actionFontFamily: 'ReaderNotoSansSCUIRegular', actionFontSize: 0, actionLineHeight: 0,
  }),
  'settings-select-tablet': new PopupSurfaceSpec({
    height: 0, width: 160, pointerWidth: 0, pointerHeight: 0,
    actionHeight: 42, actionCount: 0,
    trailingExtension: 0, anchorOverlap: 6,
    borderWidth: 1, borderRadius: 10,
    shadowRadius: 24, shadowOffsetY: 8,
    actionPaddingLeft: 14, actionPaddingRight: 14,
    actionIconSize: 14, dividerInset: 14, dividerHeight: 1,
    pointerPoints: [],
    surfaceBackgroundRole: 'app.surface.menuSolid',
    surfaceBorderRole: 'app.border.menu',
    surfaceShadowRole: 'app.shadow.selectPanel',
    pointerFillRole: 'app.surface.menuSolid',
    pointerStrokeRole: 'app.border.menu',
    actionTextRole: 'app.text.heading',
    dividerRole: 'app.border.control',
    actionFontFamily: 'ReaderNotoSansSCUIRegular', actionFontSize: 13, actionLineHeight: 16,
  }),
};

export function resolvePopupSpec(id: PopupSpecId): PopupSurfaceSpec {
  return POPUP_SPECS[id];
}
