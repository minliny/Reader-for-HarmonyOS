/** Session-only visible tree row. Fractions survive Quick/Full row-height
 * changes without trusting a virtual List's estimated total offset. */
export interface ReaderDirectoryViewportAnchor {
  bookId: string;
  navigationRevision: string;
  viewId: string;
  nodeId: string;
  visibleIndex: number;
  rowFraction: number;
  /** Progress through the fixed manga catalog's leading inset before its first row. */
  leadingInsetProgress?: number;
}
