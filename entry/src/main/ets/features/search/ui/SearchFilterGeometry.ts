import { OPTION_STACK_FONT_SCALE } from '../../../ui/controls/ReaderOptionGroupGeometry';

function nonNegative(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

/** Native text measurement supplies the label/choice sizes. This owner only
 * resolves the unified Scheme 1 top-rail two-group sheet layout and wrap/scroll budget. */
export class SearchFilterGeometry {
  readonly padding: number;
  readonly groupGap: number = 8;
  readonly sectionGap: number = 12;
  readonly labelGap: number = 12;
  readonly choiceGap: number = 6;
  readonly width: number;
  readonly innerWidth: number;
  readonly stackedLabels: boolean;
  readonly labelWidth: number;
  readonly labelHeight: number;
  readonly choiceWidths: number[];
  readonly choiceHeight: number;
  readonly choiceRows: number[][] = [];
  readonly groupHeight: number;
  readonly naturalHeight: number;
  readonly maxHeight: number;
  readonly scrollRequired: boolean;

  constructor(
    availableWidth: number,
    maximumContentHeight: number,
    labelWidth: number,
    labelHeight: number,
    choiceWidths: number[],
    choiceHeight: number,
    contentPadding: number,
    systemFontScale: number = 1,
  ) {
    this.padding = Math.min(nonNegative(contentPadding), nonNegative(availableWidth) / 2);
    this.labelWidth = Math.ceil(nonNegative(labelWidth));
    this.labelHeight = Math.ceil(nonNegative(labelHeight));
    const scale = Number.isFinite(systemFontScale) && systemFontScale > 0 ? systemFontScale : 1;
    const forceStackedChips = scale >= OPTION_STACK_FONT_SCALE;
    const effectiveGap = forceStackedChips ? 8 : this.choiceGap;
    this.choiceHeight = Math.max(forceStackedChips ? 36 : 32, Math.ceil(nonNegative(choiceHeight)));
    const chrome = this.padding * 2;
    const measuredWidths = choiceWidths.map((width: number): number => Math.max(58, Math.ceil(nonNegative(width))));
    const choiceLane = measuredWidths.reduce((width: number, item: number): number => width + item, 0) +
      Math.max(0, measuredWidths.length - 1) * this.choiceGap;
    this.width = nonNegative(availableWidth);
    this.innerWidth = Math.max(0, this.width - chrome);
    this.stackedLabels = true;
    const laneWidth = this.innerWidth;
    if (!forceStackedChips && measuredWidths.length > 0 && choiceLane <= laneWidth) {
      const equalSlot = Math.max(
        58,
        (laneWidth - Math.max(0, measuredWidths.length - 1) * this.choiceGap) / measuredWidths.length,
      );
      this.choiceWidths = measuredWidths.map((): number => equalSlot);
    } else {
      const extraStackedPadding = forceStackedChips ? 8 : 0;
      this.choiceWidths = measuredWidths.map((width: number): number => Math.min(laneWidth, width + extraStackedPadding));
    }
    let row: number[] = [];
    let used = 0;
    this.choiceWidths.forEach((width: number, index: number): void => {
      if (row.length > 0 && used + effectiveGap + width > laneWidth) {
        this.choiceRows.push(row);
        row = [];
        used = 0;
      }
      used += (row.length > 0 ? effectiveGap : 0) + width;
      row.push(index);
    });
    if (row.length > 0) this.choiceRows.push(row);
    const choicesHeight = this.choiceRows.length * this.choiceHeight +
      Math.max(0, this.choiceRows.length - 1) * effectiveGap;
    this.groupHeight = this.labelHeight + this.groupGap + choicesHeight;
    this.naturalHeight = this.groupHeight * 2 + this.sectionGap + chrome;
    this.maxHeight = nonNegative(maximumContentHeight);
    this.scrollRequired = this.naturalHeight > this.maxHeight;
  }
}
