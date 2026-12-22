export interface ReaderOptionChoice {
  readonly id: string;
  readonly label: string;
  readonly controlId?: string;
  readonly accessibilityLabel?: string;
}

export interface SegmentThumbMetrics {
  readonly width: number;
  readonly offsetX: number;
  readonly visible: boolean;
}

export const OPTION_STACK_FONT_SCALE: number = 1.75;
export const OPTION_ITEM_MIN_WIDTH_1X: number = 44;
export const OPTION_ITEM_MAX_WIDTH_1X: number = 82;
export const OPTION_CHIP_BASE_HEIGHT: number = 32;
export const OPTION_CHIP_STACKED_BASE_HEIGHT: number = 32;
export const OPTION_CHIP_LINE_HEIGHT: number = 18;
export const OPTION_FILTER_AXIS_LABEL_WIDTH: number = 34;
export const OPTION_FILTER_AXIS_GAP: number = 8;
export const OPTION_STACKED_GAP: number = 8;
export const COMPACT_OPTION_CHIP_PADDING: number = 10;
export const COMPACT_OPTION_CHIP_BORDER: number = 1;
export const COMPACT_OPTION_CHIP_GAP: number = 8;
export const COMPACT_OPTION_CHIP_ROW_GAP: number = 6;
export const OPTION_STACKED_MIN_COLUMN_WIDTH_1X: number = OPTION_ITEM_MAX_WIDTH_1X;
export const OPTION_STACKED_MIN_COLUMNS: number = 1;
export const OPTION_STACKED_UNMEASURED_COLUMNS: number = 2;
export const OPTION_STACKED_MAX_COLUMNS: number = 3;

function normalizeScale(fontScale: number): number {
  return Number.isFinite(fontScale) && fontScale > 0 ? Math.max(1, fontScale) : 1;
}

export function optionChipHeight(fontScale: number, stacked: boolean = false): number {
  const base = stacked ? OPTION_CHIP_STACKED_BASE_HEIGHT : OPTION_CHIP_BASE_HEIGHT;
  return Math.ceil(base + OPTION_CHIP_LINE_HEIGHT * Math.max(0, normalizeScale(fontScale) - 1));
}

function normalizeUnits(maxUnits: number): number {
  return Math.max(2, Number.isFinite(maxUnits) ? maxUnits : 2);
}

export function estimateOptionLabelUnits(label: string): number {
  let units = 0;
  for (let i = 0; i < label.length; i++) {
    units += label.charCodeAt(i) <= 0x7f ? 0.55 : 1.0;
  }
  return Math.max(2, units);
}

export function maxOptionLabelUnits(choices: readonly ReaderOptionChoice[]): number {
  let maxUnits = 2;
  for (let i = 0; i < choices.length; i++) {
    const units = estimateOptionLabelUnits(choices[i].label);
    if (units > maxUnits) {
      maxUnits = units;
    }
  }
  return maxUnits;
}

export function optionItemMinWidth(maxUnits: number, fontScale: number): number {
  const scale = normalizeScale(fontScale);
  const units = normalizeUnits(maxUnits);
  return Math.max(OPTION_ITEM_MIN_WIDTH_1X, Math.ceil(units * 12 * scale + 18));
}

export function optionItemMaxWidth(maxUnits: number, fontScale: number): number {
  const scale = normalizeScale(fontScale);
  const units = normalizeUnits(maxUnits);
  return Math.max(OPTION_ITEM_MAX_WIDTH_1X, Math.ceil(units * 12 * scale + 58));
}

export function compactOptionChipWidth(label: string, fontScale: number): number {
  // Reserve a full em for uppercase and wide glyphs. ArkUI measures the actual chip.
  let units = 0;
  for (const character of label) {
    if (character === ' ') units += 0.33;
    else if (/^[.,:;!'|]$/.test(character)) units += 0.5;
    else if (/^[+0-9]$/.test(character)) units += 0.7;
    else if (/^[a-ln-vx-z]$/.test(character)) units += 0.65;
    else units += 1;
  }
  const labelWidth = Math.max(2, units) * 12 * normalizeScale(fontScale);
  return Math.max(OPTION_ITEM_MIN_WIDTH_1X,
    Math.ceil(labelWidth + 2 * (COMPACT_OPTION_CHIP_PADDING + COMPACT_OPTION_CHIP_BORDER)));
}

export function compactOptionGroupRowWidth(choices: readonly ReaderOptionChoice[], fontScale: number): number {
  return choices.reduce((width: number, choice: ReaderOptionChoice): number => width + compactOptionChipWidth(choice.label, fontScale),
    Math.max(0, choices.length - 1) * COMPACT_OPTION_CHIP_GAP);
}

export function optionGroupMinRowWidth(
  choices: readonly ReaderOptionChoice[],
  fontScale: number,
  isChip: boolean,
  equalWidth: boolean = !isChip,
): number {
  const gapTotal = isChip ? Math.max(0, choices.length - 1) * 6 : 6;
  if (choices.length === 0) {
    return optionItemMinWidth(2, fontScale) + gapTotal;
  }
  if (equalWidth) {
    const slotWidth = optionItemMinWidth(maxOptionLabelUnits(choices), fontScale);
    return slotWidth * choices.length + gapTotal;
  }
  let total = 0;
  for (let i = 0; i < choices.length; i += 1) {
    total += optionItemMinWidth(estimateOptionLabelUnits(choices[i].label), fontScale);
  }
  return total + gapTotal;
}

export function shouldStackOptionGroup(
  fontScale: number,
  availableWidth: number,
  minRowWidth: number,
): boolean {
  const scale = Number.isFinite(fontScale) && fontScale > 0 ? fontScale : 1;
  if (scale >= OPTION_STACK_FONT_SCALE) {
    return true;
  }
  if (Number.isFinite(availableWidth) && availableWidth > 0 && availableWidth < minRowWidth) {
    return true;
  }
  return false;
}

export function resolveCompactOptionGroupWidth(
  choices: readonly ReaderOptionChoice[],
  fontScale: number,
  isChip: boolean,
  maxTrackWidth?: number,
): number {
  if (choices.length <= 0) {
    return 0;
  }
  const scale = normalizeScale(fontScale);
  const maxUnits = maxOptionLabelUnits(choices);
  const estimated = Math.ceil(maxUnits * 12 * scale + (isChip ? 24 : 22));
  const minSlot = optionItemMinWidth(maxUnits, scale);
  const maxSlot = Math.max(minSlot, Math.ceil((maxUnits >= 3 ? 88 : 74) * scale));
  const slot = Math.max(minSlot, Math.min(maxSlot, estimated));
  const gapTotal = isChip ? Math.max(0, choices.length - 1) * 6 : 6;
  const total = slot * choices.length + gapTotal;
  if (maxTrackWidth !== undefined && Number.isFinite(maxTrackWidth) && maxTrackWidth > 0) {
    return Math.min(maxTrackWidth, total);
  }
  return total;
}

/** Stacked option chips share equal-width columns instead of sizing by label length. */
export function resolveStackedOptionColumnCount(availableWidth: number, fontScale: number): number {
  const scale = normalizeScale(fontScale);
  const width = Number.isFinite(availableWidth) && availableWidth > 0 ? availableWidth : 0;
  if (width <= 0) return OPTION_STACKED_UNMEASURED_COLUMNS;
  const minimum = Math.ceil(OPTION_STACKED_MIN_COLUMN_WIDTH_1X * scale);
  const fit = Math.floor((width + OPTION_STACKED_GAP) / (minimum + OPTION_STACKED_GAP));
  return Math.max(OPTION_STACKED_MIN_COLUMNS, Math.min(OPTION_STACKED_MAX_COLUMNS, fit));
}

export function resolveSegmentThumbMetrics(
  trackWidth: number,
  inset: number,
  optionCount: number,
  selectedIndex: number,
): SegmentThumbMetrics {
  const safeInset = Number.isFinite(inset) && inset >= 0 ? inset : 0;
  if (
    !Number.isFinite(trackWidth) ||
    trackWidth <= safeInset * 2 ||
    !Number.isInteger(optionCount) ||
    optionCount <= 0 ||
    !Number.isInteger(selectedIndex) ||
    selectedIndex < 0 ||
    selectedIndex >= optionCount
  ) {
    return { width: 0, offsetX: 0, visible: false };
  }
  const slotWidth = (trackWidth - safeInset * 2) / optionCount;
  return {
    width: slotWidth,
    offsetX: selectedIndex * slotWidth,
    visible: slotWidth > 0,
  };
}

export function resolveGrooveThumbTrackWidth(
  measuredTrackWidth: number,
  controlWidth: number,
  availableWidth: number,
  measuredHostWidth: number,
): number {
  if (Number.isFinite(measuredTrackWidth) && measuredTrackWidth > 0) return measuredTrackWidth;
  if (Number.isFinite(controlWidth) && controlWidth > 0) return controlWidth;
  if (Number.isFinite(availableWidth) && availableWidth > 0) return availableWidth;
  if (Number.isFinite(measuredHostWidth) && measuredHostWidth > 0) return measuredHostWidth;
  return 0;
}

export function optionFilterAxisLabelWidth(fontScale: number): number {
  return Math.ceil(OPTION_FILTER_AXIS_LABEL_WIDTH * normalizeScale(fontScale));
}

export function searchFilterAxisChipsWidth(contentWidth: number, fontScale: number): number {
  return contentWidth - (optionFilterAxisLabelWidth(fontScale) + OPTION_FILTER_AXIS_GAP);
}

function maxOptionFilterRowWidth(
  fontScale: number,
  typeChoices: readonly ReaderOptionChoice[],
  sourceChoices: readonly ReaderOptionChoice[],
  budgetTypeChoices?: readonly ReaderOptionChoice[],
  budgetSourceChoices?: readonly ReaderOptionChoice[],
): number {
  let minWidth = Math.max(
    compactOptionGroupRowWidth(typeChoices, fontScale),
    compactOptionGroupRowWidth(sourceChoices, fontScale),
  );
  if (budgetTypeChoices !== undefined && budgetTypeChoices.length > 0) {
    minWidth = Math.max(minWidth, compactOptionGroupRowWidth(budgetTypeChoices, fontScale));
  }
  if (budgetSourceChoices !== undefined && budgetSourceChoices.length > 0) {
    minWidth = Math.max(minWidth, compactOptionGroupRowWidth(budgetSourceChoices, fontScale));
  }
  return minWidth;
}

export function searchFilterAxisInline(
  contentWidth: number,
  fontScale: number,
  typeChoices: readonly ReaderOptionChoice[],
  sourceChoices: readonly ReaderOptionChoice[],
  budgetTypeChoices?: readonly ReaderOptionChoice[],
  budgetSourceChoices?: readonly ReaderOptionChoice[],
): boolean {
  if (!(contentWidth > 0)) {
    return false;
  }
  const chipsWidth = searchFilterAxisChipsWidth(contentWidth, fontScale);
  if (chipsWidth <= 0) {
    return false;
  }
  const minWidth = maxOptionFilterRowWidth(
    fontScale,
    typeChoices,
    sourceChoices,
    budgetTypeChoices,
    budgetSourceChoices,
  );
  return !shouldStackOptionGroup(fontScale, chipsWidth, minWidth);
}
