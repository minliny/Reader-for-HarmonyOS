import { OPTION_STACK_FONT_SCALE } from '../../../ui/controls/ReaderOptionGroupGeometry';
import {
  readerSearchHistoryRowHeight, SEARCH_CONTROL_MIN_TARGET, SEARCH_HISTORY_MAX_ROWS,
} from '../../../ui/foundation/ReaderSearchControlGeometry';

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

/** Resolve the bounded viewport before admitting history rows. Record count
 * never causes scrolling; at most SEARCH_HISTORY_MAX_ROWS complete rows show. */
export class SearchHistoryGeometry {
  readonly innerInset: number;
  readonly topInset: number;
  readonly bottomInset: number;
  readonly headingGap: number;
  readonly headingHeight: number;
  readonly fontScale: number;
  readonly rowHeight: number;
  readonly feedbackHeight: number;
  readonly rows: number;
  readonly recordsVisible: boolean;
  readonly contentWidth: number;
  readonly bodyHeight: number;
  readonly headingVisible: boolean;
  readonly feedbackVisible: boolean;
  readonly emptyVisible: boolean;
  readonly emptyHeight: number;

  constructor(panelWidth: number, viewportHeight: number, fontScale: number,
    expandedLayout: boolean, status: string = '', measuredFeedbackHeight: number = 0,
    innerInsetOverride: number | undefined = undefined) {
    const scale = Number.isFinite(fontScale) ? Math.max(1, fontScale) : 1;
    this.fontScale = scale;
    this.innerInset = innerInsetOverride !== undefined && Number.isFinite(innerInsetOverride) ?
      Math.max(0, innerInsetOverride) : expandedLayout ? 20 : 14;
    this.contentWidth = Math.max(0, panelWidth - this.innerInset * 2);
    const heading = Math.ceil(24 * scale);
    this.headingVisible = viewportHeight >= 12 + heading + 6 + 12;
    this.topInset = this.headingVisible ? 12 : 0;
    this.bottomInset = this.headingVisible ? 12 : 0;
    this.headingHeight = this.headingVisible ? heading : 0;
    this.headingGap = this.headingVisible ? 6 : 0;
    this.rowHeight = readerSearchHistoryRowHeight(scale);
    const afterHeading = Math.max(0, viewportHeight - this.topInset - this.bottomInset - this.headingHeight - this.headingGap);
    const feedback = measuredFeedbackHeight > 0 ? measuredFeedbackHeight :
      status === 'loadFailed' || status === 'clearFailed' ? 96 * scale : status === 'loading' ? 72 * scale : 0;
    this.feedbackVisible = this.headingVisible && feedback > 0 && afterHeading >= feedback;
    this.feedbackHeight = this.feedbackVisible ? feedback : 0;
    this.bodyHeight = Math.max(0, viewportHeight - this.topInset - this.bottomInset -
      this.headingHeight - this.headingGap - this.feedbackHeight);
    const rowsInViewport = this.rowHeight > 0 ? Math.floor(this.bodyHeight / this.rowHeight) : 0;
    this.rows = Math.max(0, Math.min(rowsInViewport, SEARCH_HISTORY_MAX_ROWS));
    this.recordsVisible = this.headingVisible && this.contentWidth >= SEARCH_CONTROL_MIN_TARGET && this.rows > 0 &&
      (feedback === 0 || this.feedbackVisible);
    this.emptyHeight = Math.ceil(22 * scale);
    this.emptyVisible = this.headingVisible && this.bodyHeight >= this.emptyHeight && feedback === 0;
  }

  /** Exact panel height for the vertical rows admitted by projectSearchHistoryPanel. */
  contentHeight(rowCount: number, historyCount: number): number {
    const count = Math.max(0, Math.floor(rowCount));
    const body = count > 0 ? count * this.rowHeight :
      historyCount === 0 && this.emptyVisible ? this.emptyHeight : 0;
    return this.fixedHeight() + body;
  }

  fixedHeight(): number {
    return this.topInset + this.headingHeight + this.headingGap + this.feedbackHeight + this.bottomInset;
  }
}

export class SearchHistoryPanelLayout {
  readonly geometry: SearchHistoryGeometry;
  readonly items: string[];
  readonly height: number;

  constructor(geometry: SearchHistoryGeometry, items: string[], height: number) {
    this.geometry = geometry;
    this.items = items;
    this.height = height;
  }
}

export function projectSearchHistoryPanel(
  history: string[],
  geometry: SearchHistoryGeometry,
  unbounded: boolean = false,
): SearchHistoryPanelLayout {
  const canRenderItems = geometry.headingVisible && geometry.contentWidth >= SEARCH_CONTROL_MIN_TARGET &&
    (geometry.feedbackHeight === 0 || geometry.feedbackVisible);
  const items = unbounded ? (canRenderItems ? history.slice() : []) :
    (geometry.recordsVisible ? history.slice(0, geometry.rows) : []);
  return new SearchHistoryPanelLayout(geometry, items, geometry.contentHeight(items.length, history.length));
}

export function searchHistoryButtonHeight(fontScale: number): number {
  return readerSearchHistoryRowHeight(fontScale);
}

export class SearchHistoryViewport {
  readonly height: number;
  readonly suppressContinueCard: boolean = false;
  constructor(desiredHeight: number, barBottom: number, availableBottom: number, _continueCardBottom: number = 0,
    _continueCardTop: number = 0) {
    const available = Math.max(0, availableBottom - barBottom);
    this.height = Math.min(available, Math.max(0, Number.isFinite(desiredHeight) ? desiredHeight : 0));
  }
}

/** Search-result density, referenced to the approved 390-wide demo.
 * Consumers receive the available content width, not the full window width. */
export class SearchResultGeometry {
  readonly outerInset: number = 20;
  readonly coverToContent: number = 67 / 350;
  readonly coverAspect: number = 1.5;
  readonly columnGap: number = 12;
  readonly rowPadding: number = 14;
  readonly metadataGap: number = 4;
  readonly footerGap: number = 6;
  readonly filterIconSize: number = 20;
  readonly filterActionSize: number = 44;

  coverWidth(contentWidth: number, expandedLayout: boolean): number {
    const width = Number.isFinite(contentWidth) ? Math.max(0, contentWidth) : 0;
    return Math.min(expandedLayout ? 80 : 67, width * this.coverToContent);
  }

}

export const SEARCH_RESULT_GEOMETRY: SearchResultGeometry = new SearchResultGeometry();
