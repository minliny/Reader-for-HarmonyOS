export interface BookshelfDetailReturnFocus {
  readonly sourceId: string;
  readonly bookId: string;
  readonly listMore: boolean;
}

/** Route-owned transient viewport, separate from the durable projection choice. */
export class BookshelfViewState {
  // First entry keeps optional filters collapsed; subsequent route returns
  // preserve the user's explicit expand/collapse choice.
  filterExpanded: boolean = false;
  filterMeasuredHeight: number = 0;
  anchorKey: string = '';
  /** A native viewport sample exists; zero is also a valid saved offset. */
  anchorCaptured: boolean = false;
  anchorOffset: number = 0;
  anchorItemY: number = 0;
}
