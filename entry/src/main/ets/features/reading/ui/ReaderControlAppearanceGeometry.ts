import {
  readerControlUnit as unit, readerControlLerp as lerp, readerControlActor as actor,
  sampleReaderControlActor as sample, type ReaderControlActorFrame,
} from './ReaderControlActorGeometry.ts';

/**
 * Appearance 1691:20749, live design + recursive motion context 2026-09-05.
 * Coordinates are ContentViewport-local, not screen or moving-shell coordinates.
 * The shared Stage owns its -28 -> 0 Y, width/height, surface and handle travel.
 * User target override: remove the prototype's initial hold; every actor samples
 * the same spatial p. Never ease p here (the automatic clock owns its curve).
 */

export interface ReaderControlAppearanceActor {
  x: number;
  y: number;
  width: number;
  height: number;
  opacity: number;
}

export const READER_CONTROL_ISLAND_FONT_TARGET_HEIGHT = 44;
const READER_CONTROL_ISLAND_FONT_GAP = 4;

export interface ReaderControlIslandFontGrid {
  columns: number;
  cellWidth: number;
  columnStride: number;
  rowStride: number;
}

/** Equal slots retain their widths on a partial last row. */
export function readerControlIslandFontGrid(width: number): ReaderControlIslandFontGrid {
  const gap = READER_CONTROL_ISLAND_FONT_GAP;
  const columns = Math.max(1, Math.min(4,
    Math.floor((width + gap) / (READER_CONTROL_ISLAND_FONT_TARGET_HEIGHT + gap))));
  const cellWidth = Math.max(0, (width - gap * (columns - 1)) / columns);
  return { columns: columns, cellWidth: cellWidth, columnStride: cellWidth + gap,
    rowStride: READER_CONTROL_ISLAND_FONT_TARGET_HEIGHT + gap };
}

export function readerControlIslandFontAutoScrollDelta(position: number, height: number, verticalTravel: number): number {
  // A hold or horizontal reorder can start in an edge band. Only a movement
  // toward that edge should scroll the list beneath the dragged tile.
  if (!Number.isFinite(position) || !Number.isFinite(height) || !Number.isFinite(verticalTravel) ||
    height <= 0 || Math.abs(verticalTravel) < 4) return 0;
  const edge = Math.min(52, height / 3);
  if (verticalTravel < 0) return position < edge ? -10 * Math.min(1, (edge - position) / edge) : 0;
  return 10 * Math.max(0, Math.min(1, (position - height + edge) / edge));
}

/** One selected candidate's finite natural row sizes, not a layout-node tree. */
export interface ReaderControlAppearanceMinimumProfile {
  quickThemeColumns: number;
  quickThemeHitWidth: number;
  fullThemeColumns: number;
  quickFontColumns: number;
  fullFontColumns: number;
  quickThemeHeaderHeight: number;
  fullThemeHeaderHeight: number;
  quickFontHeaderHeight: number;
  fullFontHeaderHeight: number;
  themeLabelHeight: number;
  themeActionHeight: number;
  quickFontCellHeight: number;
  fullFontCellHeight: number;
  layoutHeaderHeight: number;
  selectLabelHeight: number;
  selectTriggerHeight: number;
  selectRowHeight: number;
  selectStacked: boolean;
  indentTriggerWidth: number;
  languageTriggerWidth: number;
  indentMenuHeight: number;
  languageMenuHeight: number;
  stepperLabelHeight: number;
  stepperValueHeight: number;
  stepperValueWidth: number;
  stepButtonTextHeight: number;
  stepButtonTextWidth: number;
  stepButtonWidth: number;
  stepperRowHeight: number;
  stepperStacked: boolean;
}

export interface ReaderControlAppearanceFrame {
  progress: number;
  fullViewportWidth: number;
  sectionWidth: number;
  contentHeight: number;
  quickContentHeight: number;
  themeExtraRows: number;
  contentTranslateX: number;
  surfaceOpacity: number;
  quickThemeHeader: ReaderControlAppearanceActor;
  fullThemeHeader: ReaderControlAppearanceActor;
  quickFontHeader: ReaderControlAppearanceActor;
  fullFontHeader: ReaderControlAppearanceActor;
  divider: ReaderControlAppearanceActor;
  themeDayAction: ReaderControlAppearanceActor;
  themeNightAction: ReaderControlAppearanceActor;
  layout: ReaderControlAppearanceActor;
  themeSwatches: ReaderControlAppearanceActor[];
  themeShells: ReaderControlAppearanceActor[];
  minimum?: ReaderControlAppearanceMinimumProfile;
}

/**
 * User override approved 2026-09-05: Import occupies its ordered grid slot,
 * defaulting to the end through the existing font-order normalizer. The raw
 * overlapping endpoint is retained only for an explicitly requested comparison.
 */
export type ReaderControlAppearanceImportLayout =
  'source-overlap-pending' | 'ordered-slot-approved';

export function sampleReaderControlAppearance(progress: number, viewportWidth: number,
  fullContentHeight: number, themeCount: number = 8, fontCount: number = 8,
  minimum?: ReaderControlAppearanceMinimumProfile): ReaderControlAppearanceFrame {
  if (minimum !== undefined) return sampleNaturalAppearance(progress, viewportWidth,
    fullContentHeight, themeCount, fontCount, minimum);
  const p = unit(progress);
  const currentWidth = Number.isFinite(viewportWidth) && viewportWidth > 0 ?
    viewportWidth : lerp(286, 338, p);
  // The Stage consumes the viewport's 286 -> 338 width track. Recover its full
  // width for a resize-safe endpoint layout; do not scale typography/actor trees.
  const fullWidth = currentWidth + 52 * (1 - p);
  const sectionWidth = Math.max(0, fullWidth - 22);
  const quickSectionWidth = Math.max(0, sectionWidth - 52);
  const fullThemeWidth = Math.max(0, (sectionWidth - 22) / 4);
  const fullThemeStride = fullThemeWidth + 6;
  const quickThemeStride = Math.max(0, (quickSectionWidth - 64.5) / 3);
  const themeSwatches: ReaderControlAppearanceActor[] = [];
  const themeShells: ReaderControlAppearanceActor[] = [];
  const count = Number.isFinite(themeCount) ? Math.max(0, Math.floor(themeCount)) : 8;
  const extraRows = Math.max(0, Math.ceil(count / 4) - 2);
  const quickExtra = extraRows * 28;
  const fullExtra = extraRows * 64.8;
  for (let index = 0; index < count; index += 1) {
    const column = index % 4;
    const row = Math.floor(index / 4);
    const fullX = 13 + column * fullThemeStride;
    const fullY = 43.39 + row * 64.8;
    themeShells.push(actor(fullX, fullY, fullThemeWidth, 58.8, p));
    // 20785..20792 are persistent, fixed-size roots. Only their position moves;
    // their 46x18 inset color swatch is not swapped for a second Full swatch.
    const fullSwatchX = fullX + (fullThemeWidth - 62.5) / 2;
    const quickSwatchX = 12 + column * quickThemeStride;
    themeSwatches.push(actor(lerp(quickSwatchX, fullSwatchX, p),
      lerp(34.9 + row * 28, 53.39 + row * 64.8, p), 62.5, 24, 1));
  }
  const height = Number.isFinite(fullContentHeight) ? Math.max(0, fullContentHeight) : 666;
  return {
    progress: p, fullViewportWidth: fullWidth, sectionWidth: sectionWidth,
    contentHeight: Math.max(height, 689 + fullExtra),
    quickContentHeight: 190 + quickExtra + Math.max(0, Math.ceil(fontCount / 4) - 2) * 31,
    themeExtraRows: extraRows,
    // Appearance-only viewport X track. Stage already applies its Y track.
    contentTranslateX: -0.9 * (1 - p),
    surfaceOpacity: p,
    quickThemeHeader: actor(12, 16 + 5 * p, Math.max(0, quickSectionWidth - 2), 15.898, 1 - p),
    fullThemeHeader: actor(13, 21 - 5 * (1 - p), Math.max(0, sectionWidth - 4), 20, p),
    quickFontHeader: actor(12, 102.9 + quickExtra + 6 * p, Math.max(0, quickSectionWidth - 2), 10, 1 - p),
    fullFontHeader: actor(11, 221 + fullExtra, sectionWidth, 16, p),
    divider: actor(11, 220 + fullExtra, sectionWidth, 1, p),
    themeDayAction: actor(sectionWidth - 145, 183 + fullExtra + 8 * (1 - p), 74, 28, p),
    themeNightAction: actor(sectionWidth - 65, 183 + fullExtra + 8 * (1 - p), 74, 28, p),
    layout: actor(11, 367 + fullExtra + 96 * (1 - p), sectionWidth, 322, p),
    themeSwatches: themeSwatches, themeShells: themeShells,
  };
}

function sampleNaturalAppearance(progress: number, viewportWidth: number, fullContentHeight: number,
  themeCount: number, fontCount: number, minimum: ReaderControlAppearanceMinimumProfile): ReaderControlAppearanceFrame {
  const p = unit(progress);
  const currentWidth = Number.isFinite(viewportWidth) && viewportWidth > 0 ? viewportWidth : lerp(286, 338, p);
  const fullWidth = currentWidth + 52 * (1 - p);
  const sectionWidth = Math.max(0, fullWidth - 22);
  const quickSectionWidth = Math.max(0, sectionWidth - 52);
  const count = Math.max(0, Math.floor(themeCount));
  const quickRows = Math.max(2, Math.ceil(count / minimum.quickThemeColumns));
  const fullRows = Math.max(2, Math.ceil(count / minimum.fullThemeColumns));
  const fullCellWidth = Math.max(0, (sectionWidth - 22 - (minimum.fullThemeColumns - 4) * 6) / minimum.fullThemeColumns);
  const fullStride = minimum.themeLabelHeight + 51.8;
  const quickTop = 34.9 + minimum.quickThemeHeaderHeight - 15.898;
  const fullTop = 43.39 + minimum.fullThemeHeaderHeight - 20;
  const quickThemeStride = 28;
  const quickFontTop = quickTop + quickRows * quickThemeStride + 12;
  const actionTop = fullTop + fullRows * fullStride + 10.01;
  const dividerTop = actionTop + minimum.themeActionHeight + 9;
  const fullFontTop = dividerTop + 1;
  const fullFontGridTop = fullFontTop + minimum.fullFontHeaderHeight + 14;
  const fullFontRows = Math.max(3, Math.ceil((fontCount + 1) / minimum.fullFontColumns));
  const layoutTop = fullFontGridTop + (fullFontRows - 1) * (minimum.fullFontCellHeight + 8) + minimum.fullFontCellHeight + 10;
  const layoutHeight = 10 + minimum.layoutHeaderHeight + 11 + minimum.selectRowHeight * 2 + minimum.stepperRowHeight * 4 + 32;
  const quickFontRows = Math.max(2, Math.ceil(fontCount / minimum.quickFontColumns));
  const quickHeight = quickFontTop + minimum.quickFontHeaderHeight + 3 +
    (quickFontRows - 1) * (minimum.quickFontCellHeight + 4) + minimum.quickFontCellHeight + 16.1;
  const themeSwatches: ReaderControlAppearanceActor[] = [];
  const themeShells: ReaderControlAppearanceActor[] = [];
  for (let index = 0; index < count; index += 1) {
    const fullColumn = index % minimum.fullThemeColumns;
    const fullRow = Math.floor(index / minimum.fullThemeColumns);
    const quickColumn = index % minimum.quickThemeColumns;
    const quickRow = Math.floor(index / minimum.quickThemeColumns);
    const fullX = 13 + fullColumn * (fullCellWidth + 6);
    const fullY = fullTop + fullRow * fullStride;
    const quickStride = minimum.quickThemeColumns > 1 ?
      Math.max(0, (quickSectionWidth - 64.5) / (minimum.quickThemeColumns - 1)) : 0;
    themeShells.push(actor(fullX, fullY, fullCellWidth, minimum.themeLabelHeight + 45.8, p));
    themeSwatches.push(actor(lerp(12 + quickColumn * quickStride, fullX + (fullCellWidth - 62.5) / 2, p),
      lerp(quickTop + quickRow * quickThemeStride, fullY + 10, p), 62.5, 24, 1));
  }
  return {
    progress: p, fullViewportWidth: fullWidth, sectionWidth,
    contentHeight: Math.max(Number.isFinite(fullContentHeight) ? fullContentHeight : 0, layoutTop + layoutHeight),
    quickContentHeight: quickHeight, themeExtraRows: Math.max(0, fullRows - 2),
    contentTranslateX: -.9 * (1 - p), surfaceOpacity: p,
    quickThemeHeader: actor(12, 16 + 5 * p, Math.max(0, quickSectionWidth - 2), minimum.quickThemeHeaderHeight, 1 - p),
    fullThemeHeader: actor(13, 21 - 5 * (1 - p), Math.max(0, sectionWidth - 4), minimum.fullThemeHeaderHeight, p),
    quickFontHeader: actor(12, quickFontTop + 6 * p, Math.max(0, quickSectionWidth - 2), minimum.quickFontHeaderHeight, 1 - p),
    fullFontHeader: actor(11, fullFontTop, sectionWidth, minimum.fullFontHeaderHeight, p),
    divider: actor(11, dividerTop, sectionWidth, 1, p),
    themeDayAction: actor(sectionWidth - 145, actionTop + 8 * (1 - p), 74, minimum.themeActionHeight, p),
    themeNightAction: actor(sectionWidth - 65, actionTop + 8 * (1 - p), 74, minimum.themeActionHeight, p),
    layout: actor(11, layoutTop + 96 * (1 - p), sectionWidth, layoutHeight, p),
    themeSwatches, themeShells, minimum,
  };
}

/** Stable font identity can occupy different Quick/Full slots after reordering. */
export function readerControlAppearanceFontActor(frame: ReaderControlAppearanceFrame,
  quickIndex: number, fullIndex: number, importSlot: boolean = false,
  importLayout: ReaderControlAppearanceImportLayout = 'ordered-slot-approved'): ReaderControlAppearanceActor {
  const p = frame.progress;
  if (frame.minimum !== undefined) {
    const natural = frame.minimum;
    const fullWidth = Math.max(0, (frame.sectionWidth - 24 - (natural.fullFontColumns - 4) * 8) / natural.fullFontColumns);
    const quickWidth = Math.max(0, (frame.sectionWidth - 66 - (natural.quickFontColumns - 4) * 4) / natural.quickFontColumns);
    const fullX = 11 + Math.max(0, fullIndex) % natural.fullFontColumns * (fullWidth + 8);
    const fullY = frame.fullFontHeader.y + natural.fullFontHeaderHeight + 14 +
      Math.floor(Math.max(0, fullIndex) / natural.fullFontColumns) * (natural.fullFontCellHeight + 8);
    if (importSlot) return actor(importLayout === 'ordered-slot-approved' ? fullX : 11,
      (importLayout === 'ordered-slot-approved' ? fullY : frame.fullFontHeader.y + natural.fullFontHeaderHeight + 14) + 8 * (1 - p),
      fullWidth, natural.fullFontCellHeight, p);
    const quickX = 12 + Math.max(0, quickIndex) % natural.quickFontColumns * (quickWidth + 4);
    const quickY = frame.quickFontHeader.y - 6 * p + natural.quickFontHeaderHeight + 3 +
      Math.floor(Math.max(0, quickIndex) / natural.quickFontColumns) * (natural.quickFontCellHeight + 4);
    return actor(lerp(quickX, fullX, p), lerp(quickY, fullY, p), lerp(quickWidth, fullWidth, p),
      lerp(natural.quickFontCellHeight, natural.fullFontCellHeight, p), 1);
  }
  const fullWidth = Math.max(0, (frame.sectionWidth - 24) / 4);
  const quickWidth = Math.max(0, (frame.sectionWidth - 66) / 4);
  const fullColumn = Math.max(0, fullIndex) % 4;
  const fullRow = Math.floor(Math.max(0, fullIndex) / 4);
  const fullX = 11 + fullColumn * (fullWidth + 8);
  const fullY = 251 + frame.themeExtraRows * 64.8 + fullRow * 38;
  if (importSlot) {
    // Raw 20807 overlaps System at (11,251). The default ordered slot is the
    // user-approved product overlay, never a claimed original Figma coordinate.
    const importX = importLayout === 'ordered-slot-approved' ? fullX : 11;
    const importY = importLayout === 'ordered-slot-approved' ? fullY : 251 + frame.themeExtraRows * 64.8;
    return actor(importX, importY + 8 * (1 - p), fullWidth, 30, p);
  }
  const quickColumn = Math.max(0, quickIndex) % 4;
  const quickRow = Math.floor(Math.max(0, quickIndex) / 4);
  return actor(lerp(12 + quickColumn * (quickWidth + 4), fullX, p),
    lerp(115.9 + frame.themeExtraRows * 28 + quickRow * 31, fullY, p), lerp(quickWidth, fullWidth, p),
    lerp(27, 30, p), 1);
}

/** Input hit regions are available only on the current stable input surface. */
export function readerControlAppearanceEndpoint(progress: number,
  interactionEnabled: boolean): 'none' | 'quick' | 'full' {
  if (!interactionEnabled) return 'none';
  const p = unit(progress);
  if (p === 0) return 'quick';
  if (p === 1) return 'full';
  return 'none';
}

/** Import is Full-only, including when a saved custom order places it first. */
export function readerControlAppearanceFontInput(progress: number,
  interactionEnabled: boolean, importSlot: boolean,
  importLayout: ReaderControlAppearanceImportLayout = 'ordered-slot-approved'): boolean {
  const endpoint = readerControlAppearanceEndpoint(progress, interactionEnabled);
  return importSlot ? endpoint === 'full' && importLayout === 'ordered-slot-approved' :
    endpoint !== 'none';
}

/** Uses the held cell's center in viewport-local coordinates, without easing. */
export function readerControlAppearanceFontDropIndex(frame: ReaderControlAppearanceFrame,
  originX: number, originY: number, deltaX: number, deltaY: number, slotCount: number): number {
  if (!Number.isFinite(slotCount) || slotCount < 1) return -1;
  const count = Math.floor(slotCount);
  if (frame.minimum !== undefined) {
    const profile = frame.minimum;
    const x = Number.isFinite(deltaX) ? deltaX : 0;
    const y = Number.isFinite(deltaY) ? deltaY : 0;
    const width = Math.max(0, (frame.sectionWidth - 24 - (profile.fullFontColumns - 4) * 8) / profile.fullFontColumns);
    const column = Math.max(0, Math.min(profile.fullFontColumns - 1,
      Math.floor((originX - 11 + width / 2 + x) / (width + 8))));
    const top = frame.fullFontHeader.y + profile.fullFontHeaderHeight + 14;
    const row = Math.max(0, Math.min(Math.ceil(count / profile.fullFontColumns) - 1,
      Math.floor((originY - top + profile.fullFontCellHeight / 2 + y) / (profile.fullFontCellHeight + 8))));
    return Math.max(0, Math.min(count - 1, row * profile.fullFontColumns + column));
  }
  const width = Math.max(0, (frame.sectionWidth - 24) / 4);
  const x = Number.isFinite(deltaX) ? deltaX : 0;
  const y = Number.isFinite(deltaY) ? deltaY : 0;
  const column = Math.max(0, Math.min(3, Math.floor((originX - 11 + width / 2 + x) / (width + 8))));
  const row = Math.max(0, Math.min(Math.ceil(count / 4) - 1,
    Math.floor((originY - 251 - frame.themeExtraRows * 64.8 + 15 + y) / 38)));
  return Math.max(0, Math.min(count - 1, row * 4 + column));
}

export type ReaderControlSettingsGroup = 'direction' | 'pageTurn' | 'timeout';
export type ReaderControlSettingsAddedGroup = 'status' | 'typography' | 'control';

export interface ReaderControlSettingsEndpointMinimum {
  width: number;
  labelHeights: number[];
  optionHeights: number[];
  columns: number[];
  titleHeight: number;
  addedTitleHeight: number;
  toggleLabelHeight: number;
  toggleRowHeight: number;
  fits: boolean;
}
export interface ReaderControlSettingsMinimumProfile {
  quick: ReaderControlSettingsEndpointMinimum;
  full: ReaderControlSettingsEndpointMinimum;
}

export interface ReaderControlSettingsFrame {
  title: ReaderControlActorFrame;
  screenHeight: number;
  contentHeight: number;
  toggleLabelHeight: number;
  labels: ReaderControlActorFrame[];
  bars: ReaderControlActorFrame[];
  directionChoices: ReaderControlActorFrame[];
  pageChoices: ReaderControlActorFrame[];
  timeoutChoices: ReaderControlActorFrame[];
  groups: ReaderControlActorFrame[];
  children: ReaderControlActorFrame[];
}

/** One immutable pose shared by all mounted Settings actor attributes. */
export function sampleReaderControlSettings(p: number, width: number,
  minimum?: ReaderControlSettingsMinimumProfile): ReaderControlSettingsFrame {
  if (minimum !== undefined) return sampleMeasuredSettings(p, minimum);
  const bars = [readerControlSettingsBar(0, p, width), readerControlSettingsBar(1, p, width),
    readerControlSettingsBar(2, p, width)];
  const directionChoices: ReaderControlActorFrame[] = [];
  const pageChoices: ReaderControlActorFrame[] = [];
  for (let i = 0; i < 3; i++) directionChoices.push(readerControlSettingsChoice(3, i, p, bars[0].width));
  for (let i = 0; i < 5; i++) pageChoices.push(readerControlSettingsChoice(5, i, p, bars[1].width));
  const groupWidth = Math.max(0, width - 30);
  return {
    title: readerControlSettingsScreenTitle(p),
    screenHeight: 258, contentHeight: lerp(190, 732, unit(p)), toggleLabelHeight: 16,
    labels: [readerControlSettingsLabel(0, p), readerControlSettingsLabel(1, p), readerControlSettingsLabel(2, p)],
    bars, directionChoices, pageChoices, timeoutChoices: pageChoices.slice(),
    groups: [readerControlSettingsAddedGroup('status', p, width),
      readerControlSettingsAddedGroup('typography', p, width), readerControlSettingsAddedGroup('control', p, width)],
    children: [readerControlSettingsAddedChild('divider', 0, p, groupWidth),
      readerControlSettingsAddedChild('title', 0, p, groupWidth),
      readerControlSettingsAddedChild('row', 0, p, groupWidth),
      readerControlSettingsAddedChild('row', 1, p, groupWidth),
      readerControlSettingsAddedChild('row', 2, p, groupWidth)],
  };
}

/** Local coordinates inside PersistentModule/Settings/Screen (15,5). */
export function readerControlSettingsLabel(index: number, p: number): ReaderControlActorFrame {
  // Compact endpoint reserves a clear title lane (0..16vp). The previous
  // 15vp label origin intersected the title's 17..33vp box and its own
  // segment bar. Keep the same row rhythm while moving the compact labels
  // and bars down; full endpoint remains Figma exact.
  return sample(actor(4, 18 + 54 * index, 248, 12),
    actor(0, 37 + 72 * index, 150, 16), p);
}

export function readerControlSettingsBar(index: number, p: number,
  availableWidth: number): ReaderControlActorFrame {
  const progress = unit(p);
  const delta = availableWidth - lerp(286, 338, progress);
  const value = sample(actor(4, 35 + 54 * index, 248, 30),
    actor(0, 61 + 72 * index, 308, 33), progress);
  return actor(value.x, value.y, Math.max(0, value.width + delta), value.height);
}

/** Each option keeps its own source track under the animated bar.
 * Nonuniform gaps are recovered values, not rounded uniform fractions. */
export function readerControlSettingsChoice(count: number, index: number, p: number,
  barWidth: number): ReaderControlActorFrame {
  const progress = unit(p);
  const quickX = count === 3 ? [3, 84, 166] : [3, 52, 101, 149, 198];
  const fullX = count === 3 ? [3, 104.66, 206.32] : [3, 64, 125, 186, 247];
  const base = sample(actor(quickX[index], 3, count === 3 ? 79 : 47, 24),
    actor(fullX[index], 3, count === 3 ? 98.66 : 58, 27), progress);
  const delta = barWidth - lerp(248, 308, progress);
  return actor(base.x + delta * index / count, base.y,
    Math.max(0, base.width + delta / count), base.height);
}

export function readerControlSettingsScreenTitle(p: number): ReaderControlActorFrame {
  return sample(actor(0, 0, 160, 16, 0), actor(0, 9, 160, 16), p);
}

export function readerControlSettingsAddedGroup(group: ReaderControlSettingsAddedGroup,
  p: number, availableWidth: number): ReaderControlActorFrame {
  const y = group === 'status' ? 263 : group === 'typography' ? 432 : 563;
  const translation = group === 'status' ? 14 : group === 'typography' ? 18 : 22;
  const height = group === 'typography' ? 131 : 169;
  return sample(actor(15, y + translation, Math.max(0, availableWidth - 30), height, 0),
    actor(15, y, Math.max(0, availableWidth - 30), height), p);
}

/** Children are local to the animated parent: alpha is p*p, Y includes BOTH
 * translations. The renderer owns actual composition, not this sampler. */
export function readerControlSettingsAddedChild(kind: 'divider' | 'title' | 'row',
  index: number, p: number, groupWidth: number): ReaderControlActorFrame {
  const y = kind === 'divider' ? 0 : kind === 'title' ? 21 : 43 + 38 * index;
  const translation = kind === 'divider' ? 18 : kind === 'title' ? 21 : 24 + 3 * index;
  const height = kind === 'divider' ? 1 : kind === 'title' ? 16 : 38;
  const width = kind === 'title' ? Math.min(160, groupWidth) : groupWidth;
  return sample(actor(0, y + translation, width, height, 0), actor(0, y, width, height), p);
}

/** Natural endpoints, sampled by the original shared p. Icons and switches keep their dimensions. */
function measuredSettingsEndpoint(form: ReaderControlSettingsEndpointMinimum, full: boolean,
  added: ReaderControlSettingsEndpointMinimum): ReaderControlSettingsFrame {
  const p = full ? 1 : 0;
  const frame = sampleReaderControlSettings(p, form.width);
  frame.title.height = form.titleHeight;
  frame.title.width = Math.max(0, Math.min(160, form.width - 30));
  let labelY = full ? 37 + form.titleHeight - 16 : 18;
  for (let row = 0; row < 3; row++) {
    const label = frame.labels[row]; const bar = frame.bars[row];
    label.y = labelY; label.height = form.labelHeights[row];
    label.width = Math.max(0, form.width - 30);
    bar.y = label.y + label.height + (full ? 8 : 5);
    const count = row === 0 ? 3 : 5;
    bar.height = Math.ceil(count / form.columns[row]) * (form.optionHeights[row] + 3) + 3;
    labelY = bar.y + bar.height + (full ? 15 : 7);
  }
  frame.directionChoices = measuredSettingsChoices(3, form.columns[0], p, frame.bars[0].width, form.optionHeights[0]);
  frame.pageChoices = measuredSettingsChoices(5, form.columns[1], p, frame.bars[1].width, form.optionHeights[1]);
  frame.timeoutChoices = measuredSettingsChoices(5, form.columns[2], p, frame.bars[2].width, form.optionHeights[2]);
  frame.screenHeight = Math.max(258, frame.bars[2].y + frame.bars[2].height + 20);
  // Extra groups share the Full natural rows during the same morph; no second tree.
  const fullFrame = full ? frame : measuredSettingsEndpoint(added, true, added);
  const titleY = 21;
  const rowY = titleY + added.addedTitleHeight + 6;
  const statusHeight = rowY + 3 * added.toggleRowHeight + 12;
  const typographyHeight = rowY + 2 * added.toggleRowHeight + 12;
  const firstGroupY = 5 + fullFrame.screenHeight;
  const groupYs = [firstGroupY, firstGroupY + statusHeight, firstGroupY + statusHeight + typographyHeight];
  const groupHeights = [statusHeight, typographyHeight, statusHeight];
  for (let index = 0; index < 3; index++) {
    frame.groups[index].y = groupYs[index] + (full ? 0 : 14 + 4 * index);
    frame.groups[index].height = groupHeights[index];
  }
  frame.children[1].height = added.addedTitleHeight;
  for (let row = 0; row < 3; row++) {
    frame.children[2 + row].y = rowY + row * added.toggleRowHeight + (full ? 0 : 24 + 3 * row);
    frame.children[2 + row].height = added.toggleRowHeight;
  }
  frame.toggleLabelHeight = added.toggleLabelHeight;
  frame.contentHeight = full ? groupYs[2] + statusHeight : Math.max(190, frame.bars[2].y + frame.bars[2].height + 5);
  return frame;
}
function measuredSettingsChoices(count: number, columns: number, p: number, width: number,
  height: number): ReaderControlActorFrame[] {
  const result: ReaderControlActorFrame[] = [];
  for (let index = 0; index < count; index++) {
    if (columns === count) {
      const original = readerControlSettingsChoice(count, index, p, width);
      original.height = height; result.push(original);
    } else {
      const cellWidth = Math.max(0, (width - 6 - 3 * (columns - 1)) / columns);
      result.push(actor(3 + index % columns * (cellWidth + 3), 3 + Math.floor(index / columns) * (height + 3), cellWidth, height));
    }
  }
  return result;
}
function sampleMeasuredSettings(p: number, minimum: ReaderControlSettingsMinimumProfile): ReaderControlSettingsFrame {
  const q = measuredSettingsEndpoint(minimum.quick, false, minimum.full);
  const f = measuredSettingsEndpoint(minimum.full, true, minimum.full);
  const current = sampleReaderControlSettings(p, lerp(minimum.quick.width, minimum.full.width, unit(p)));
  current.title = sample(q.title, f.title, p);
  current.screenHeight = lerp(q.screenHeight, f.screenHeight, unit(p));
  current.contentHeight = lerp(q.contentHeight, f.contentHeight, unit(p));
  current.toggleLabelHeight = lerp(q.toggleLabelHeight, f.toggleLabelHeight, unit(p));
  for (let row = 0; row < 3; row++) {
    current.labels[row] = sample(q.labels[row], f.labels[row], p);
    current.bars[row] = sample(q.bars[row], f.bars[row], p);
    current.groups[row] = sample(q.groups[row], f.groups[row], p);
  }
  for (let i = 0; i < 3; i++) current.directionChoices[i] = sample(q.directionChoices[i], f.directionChoices[i], p);
  for (let i = 0; i < 5; i++) {
    current.pageChoices[i] = sample(q.pageChoices[i], f.pageChoices[i], p);
    current.timeoutChoices[i] = sample(q.timeoutChoices[i], f.timeoutChoices[i], p);
    current.children[i] = sample(q.children[i], f.children[i], p);
  }
  return current;
}
