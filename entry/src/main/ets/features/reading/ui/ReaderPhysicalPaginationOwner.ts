import { hasKnownReadingImageGeometry, type ReadingChapterWindow, type ReadingSessionImage } from '../application/ReadingChapterWindow.ts';
import type { MeasuredReadingLine } from '../application/ReadingMeasurementFacts';
import type { ReadingDocumentRange } from '../application/ReadingSurfaceLayoutMap';
import type { ReaderPageTurnDirection } from './ReaderPageGestureState';
import { ReadingPaginationIndex, ReadingPaginationPrefix,
  type ReadingIndexedPage, type ReadingPaginationKey, type ReadingPaginationPrefixObservation } from '../application/ReadingPaginationIndex.ts';
import { ReaderPageTurnTarget } from '../presentation/ReaderPageTurnTarget.ts';

export type ReaderMeasuredParagraphResult = 'continue' | 'page-ready' | 'waiting';
export type ReaderMeasuredBatchResult = 'page-ready' | 'waiting' | 'next-batch';

export interface ReaderMeasuredBatchInput<TParagraph> {
  paragraphStart: (paragraph: TParagraph) => number;
  knownEnd: () => number | undefined;
  consumeParagraph: (paragraph: TParagraph, batchIndex: number, knownEnd: number | undefined) => ReaderMeasuredParagraphResult;
  releaseMeasurement: () => void;
  prepareNextBatch: () => boolean;
}

export function admittedMeasuredPageCapacity(capacity: number): number {
  if (!Number.isFinite(capacity) || capacity <= 0) throw new Error('PAGINATION_SURFACE_HEIGHT_INVALID');
  return capacity;
}

export interface ReaderMeasuredImageGeometry {
  capacity: (startScalar: number) => number;
  lineHeight: () => number;
  paragraphSpacing: () => number;
  scaledHeight: (capacity: number) => number;
}

export interface ReaderMeasuredImagePlan {
  readonly result: 'waiting' | 'page-ready' | 'outside-page' | 'admitted';
  readonly height: number;
}

function measuredImageHeight(image: ReadingSessionImage, input: ReaderMeasuredImageGeometry, capacity: number): number {
  return image.state === 'ready' || hasKnownReadingImageGeometry(image) ?
    input.scaledHeight(capacity) : input.lineHeight();
}

export interface ReaderForwardMeasuredLinesInput {
  readonly knownEnd: number | undefined;
  readonly isParagraphStart: boolean;
  capacity: () => number;
  paragraphSpacing: () => number;
  spanHeight: (firstLineIndex: number, lastLineIndex: number) => number;
  appendLine: (line: MeasuredReadingLine, height: number, isParagraphStart: boolean, firstNativeLine: boolean) => void;
}

export interface ReaderSelectedReverseLines {
  readonly lines: MeasuredReadingLine[];
  readonly height: number;
  readonly full: boolean;
}

export interface ReaderMeasuredPageEndInput {
  residentRange: () => ReadingDocumentRange | undefined;
  isReverse: () => boolean;
  knownEnd: () => number | undefined;
  gapText: (startScalar: number, endScalar: number) => string;
  lastMeasurable: () => number;
}

export interface ReaderCanonicalPageRequest {
  readonly offset: number;
  readonly unresolvedAnchor: number;
}

export interface ReaderPhysicalPageReceipt {
  readonly startScalar: number;
  readonly endScalar: number;
  paginationKey: ReadingPaginationKey | undefined;
  paginationObservation: ReadingPaginationPrefixObservation | undefined;
}

export interface ReaderPhysicalPageAdmission {
  readonly key: ReadingPaginationKey;
  readonly requestedAnchor: number;
  readonly chapterStartRequest: number | undefined;
  readonly draft: ReadingPaginationPrefix | undefined;
  readonly previousChapterMeasurement: boolean;
  readonly lastVisibleScalar: number;
  readonly contentScalarLength: number;
  readonly partialDocument: boolean;
}

export interface ReaderPhysicalPageAdmissionResult {
  readonly draft: ReadingPaginationPrefix | undefined;
  readonly completed: boolean;
}

export interface ReaderAdjacentPageEvidence {
  readonly chapterIndex: number;
  readonly startScalar: number;
  readonly endScalar: number;
  readonly window: ReadingChapterWindow;
  readonly currentKey: () => ReadingPaginationKey;
  readonly chapterKey: (chapterIndex: number) => ReadingPaginationKey | undefined;
  readonly lastVisibleScalar: () => number;
  readonly chapterStartsAtPage?: () => boolean;
  readonly gapText?: (startScalar: number, endScalar: number) => string | undefined;
}

export function readerPageOpensChapter(
  startScalar: number,
  residentStart: number | undefined,
  firstParagraphStart: number | undefined,
): boolean {
  return residentStart === 0 && firstParagraphStart !== undefined && startScalar <= firstParagraphStart;
}


export { ReaderPageTurnTarget };

/** Owns bounded physical-page packing state and admission of measured facts.
 * Uses the existing exact pagination index/prefix implementation. Never infers
 * boundaries from history, a partial document, or an unmeasured chapter head. */
export class ReaderPhysicalPaginationOwner<TFragment> {
  readonly index: ReadingPaginationIndex = new ReadingPaginationIndex();
  draft: ReadingPaginationPrefix | undefined = undefined;
  requestedAnchor: number = -1;
  fragments: TFragment[] = [];
  startScalar: number = -1;
  endScalar: number = -1;
  height: number = 0;

  canFit(height: number, paragraphSpace: number, capacity: number): boolean {
    return this.fragments.length === 0 || this.height + paragraphSpace + height <= capacity;
  }

  canAppend(height: number, isParagraphStart: boolean, paragraphSpacing: number, capacity: number): boolean {
    return this.canFit(height, this.paragraphSpace(isParagraphStart, paragraphSpacing), capacity);
  }

  appendFragment(fragment: TFragment, startScalar: number, endScalar: number,
    measuredHeight: number, isParagraphStart: boolean, paragraphSpacing: number): void {
    const space = this.paragraphSpace(isParagraphStart, paragraphSpacing);
    if (this.fragments.length === 0) this.startScalar = startScalar;
    this.height += space + measuredHeight;
    this.endScalar = endScalar;
    this.fragments.push(fragment);
  }

  canPrepend(height: number, paragraphSpacing: number, capacity: number, hasSelectedFragment: boolean = false): boolean {
    // The first native line retains existing overflow admission. Once a reverse
    // paragraph has selected a line, that provisional prefix counts as content
    // even before its native recipe/resources can be transferred atomically.
    return this.fragments.length === 0 && !hasSelectedFragment ||
      this.height + this.paragraphSpace(true, paragraphSpacing) + height <= capacity;
  }

  prependFragments(fragments: TFragment[], startScalar: number, measuredHeight: number, paragraphSpacing: number): void {
    if (fragments.length === 0) return;
    const space = this.paragraphSpace(true, paragraphSpacing);
    this.fragments = fragments.concat(this.fragments);
    this.startScalar = startScalar;
    this.height += space + measuredHeight;
    // Reverse measurement begins at an observed end boundary; inserting an
    // earlier paragraph cannot replace that boundary with its own end scalar.
  }

  private paragraphSpace(isParagraphStart: boolean, configured: number): number {
    return isParagraphStart && this.fragments.length > 0 ? configured : 0;
  }

  resetPage(): void {
    this.fragments = [];
    this.startScalar = -1;
    this.endScalar = -1;
    this.height = 0;
  }

  resetDraft(): void {
    this.draft = undefined;
    this.requestedAnchor = -1;
  }

  /** Draws no native content. A wait preserves the current batch suffix and a
   * full page does not read or release later native paragraph controllers. */
  advanceMeasuredReadingBatch<TParagraph>(
    batch: TParagraph[],
    input: ReaderMeasuredBatchInput<TParagraph>,
  ): ReaderMeasuredBatchResult {
    for (let batchIndex = 0; batchIndex < batch.length; batchIndex += 1) {
      const paragraph = batch[batchIndex];
      const knownEnd = input.knownEnd();
      if (knownEnd !== undefined && input.paragraphStart(paragraph) >= knownEnd) {
        this.endScalar = knownEnd;
        return 'page-ready';
      }
      const result = input.consumeParagraph(paragraph, batchIndex, knownEnd);
      if (result === 'waiting') batch.splice(0, batchIndex);
      if (result !== 'continue') return result;
    }

    input.releaseMeasurement();
    batch.length = 0;
    const knownEnd = input.knownEnd();
    if (knownEnd !== undefined && this.endScalar >= knownEnd) {
      this.endScalar = knownEnd;
      return 'page-ready';
    }
    return input.prepareNextBatch() ? 'next-batch' : 'page-ready';
  }

  planForwardMeasuredImage(
    image: ReadingSessionImage, input: ReaderMeasuredImageGeometry,
  ): ReaderMeasuredImagePlan {
    const capacity = admittedMeasuredPageCapacity(input.capacity(image.startScalar));
    // An already full text page must not wait for the next page's decode.
    if (!this.canAppend(Math.min(1, input.lineHeight()), true, input.paragraphSpacing(), capacity)) {
      return { result: 'page-ready', height: 0 };
    }
    if (image.state === 'pending' && !hasKnownReadingImageGeometry(image)) return { result: 'waiting', height: 0 };
    const height = measuredImageHeight(image, input, capacity);
    return this.canAppend(height, true, input.paragraphSpacing(), capacity) ?
      { result: 'admitted', height } : { result: 'page-ready', height: 0 };
  }

  planReverseMeasuredImage(
    image: ReadingSessionImage, endScalar: number, input: ReaderMeasuredImageGeometry,
  ): ReaderMeasuredImagePlan {
    if (image.state === 'pending' && !hasKnownReadingImageGeometry(image)) return { result: 'waiting', height: 0 };
    if (!(image.endScalar <= endScalar)) return { result: 'outside-page', height: 0 };
    // Reverse capacity may read the chapter title, so only request it for an
    // image eligible to belong to the prior page.
    const capacity = input.capacity(image.startScalar);
    const height = measuredImageHeight(image, input, capacity);
    return this.canPrepend(height, input.paragraphSpacing(), capacity) ?
      { result: 'admitted', height } : { result: 'page-ready', height: 0 };
  }

  /** Use the admitted span height (including the earlier line spacing), never a
   * sum of individual native line metrics. Leave a rejected line untouched. */
  admitForwardMeasuredLines(
    lines: MeasuredReadingLine[],
    input: ReaderForwardMeasuredLinesInput,
  ): ReaderMeasuredParagraphResult {
    let firstLine: number | undefined;
    let nativeHeight = 0;
    for (const line of lines) {
      if (input.knownEnd !== undefined && line.startScalar >= input.knownEnd) {
        this.endScalar = input.knownEnd;
        return 'page-ready';
      }
      if (input.knownEnd !== undefined && line.endScalar > input.knownEnd)
        throw new Error('PAGINATION_KNOWN_PAGE_BOUNDARY_CHANGED');
      const capacity = admittedMeasuredPageCapacity(input.capacity());
      const isParagraphStart = input.isParagraphStart && line.lineIndex === 0;
      const candidate = input.spanHeight(firstLine ?? line.lineIndex, line.lineIndex);
      const height = candidate - nativeHeight;
      if (!this.canAppend(height, isParagraphStart, input.paragraphSpacing(), capacity)) return 'page-ready';
      const firstNativeLine = firstLine === undefined;
      if (firstNativeLine) firstLine = line.lineIndex;
      nativeHeight = candidate;
      input.appendLine(line, height, isParagraphStart, firstNativeLine);
    }
    return 'continue';
  }

  selectReverseMeasuredLines(
    lines: MeasuredReadingLine[],
    spanHeight: (firstLineIndex: number, lastLineIndex: number) => number,
    capacityAt: (startScalar: number) => number, paragraphSpacing: () => number,
  ): ReaderSelectedReverseLines {
    const selected: MeasuredReadingLine[] = [];
    let height = 0;
    for (const line of lines) {
      const candidate = spanHeight(line.lineIndex, lines[0].lineIndex);
      const capacity = capacityAt(line.startScalar);
      if (!this.canPrepend(candidate, paragraphSpacing(), capacity, selected.length > 0))
        return { lines: selected, height, full: true };
      selected.unshift(line);
      height = candidate;
    }
    return { lines: selected, height, full: false };
  }

  admitMeasuredPageEnd(input: ReaderMeasuredPageEndInput): 'empty' | 'expand-after' | 'ready' {
    if (this.fragments.length === 0 || this.startScalar < 0 || this.endScalar < this.startScalar) return 'empty';
    const resident = input.residentRange();
    const knownEnd = input.isReverse() ? undefined : input.knownEnd();
    if (knownEnd !== undefined && this.endScalar < knownEnd) {
      if (resident !== undefined && resident.endScalar < knownEnd) return 'expand-after';
      if (input.gapText(this.endScalar, knownEnd).trim().length !== 0)
        throw new Error('PAGINATION_KNOWN_PAGE_BOUNDARY_CHANGED');
      this.endScalar = knownEnd;
    }
    if (resident !== undefined && resident.endScalar < resident.totalScalars && !input.isReverse() &&
      knownEnd === undefined && this.endScalar > input.lastMeasurable()) return 'expand-after';
    return 'ready';
  }

  canonicalMeasuredPageRequest(
    key: ReadingPaginationKey, chapterStart: () => number, target: number,
    nextCoveredScalar: (endScalar: number) => number = (endScalar: number): number => endScalar,
    draft?: ReadingPaginationPrefix,
    useProvidedDraft: boolean = false,
  ): ReaderCanonicalPageRequest {
    const known = this.index.findContainingPage(key, target);
    const prefix = useProvidedDraft ? draft : this.draft;
    const headPrefix = prefix !== undefined && prefix.matches(key) &&
      prefix.isCanonicalPrefixForChapterStart(chapterStart()) ? prefix : undefined;
    // Keep gaps between page requests and visible glyphs on the preceding
    // page, matching the admitted complete index's lookup rule.
    const knownStart = known?.startScalar ??
      (headPrefix !== undefined && target < nextCoveredScalar(headPrefix.nextRequestScalar()) ?
        headPrefix.pageStartScalarAt(Math.max(0, headPrefix.pageIndexAtOrBefore(target))) : undefined);
    return {
      offset: knownStart ?? headPrefix?.nextRequestScalar() ?? chapterStart(),
      unresolvedAnchor: knownStart === undefined ? target : -1,
    };
  }

  observe(page: ReaderPhysicalPageReceipt, input: ReaderPhysicalPageAdmission): ReaderPhysicalPageAdmissionResult {
    const key = input.key;
    if (input.requestedAnchor < 0) {
      return { draft: undefined, completed: true };
    }
    const observation: ReadingPaginationPrefixObservation = {
      requestScalar: input.requestedAnchor, startScalar: page.startScalar, endScalarExclusive: page.endScalar,
    };
    let draft = input.draft;
    if (draft === undefined || !draft.matches(key) || !draft.admit(observation)) {
      if (input.previousChapterMeasurement && draft !== undefined && draft.matches(key))
        throw new Error('PAGINATION_PREVIOUS_PAGE_NOT_ADJACENT');
      draft = new ReadingPaginationPrefix(key, observation);
    }
    if (!this.sameKey(draft.key, key)) return { draft, completed: false };
    if (page.paginationObservation !== undefined) {
      const original = page.paginationObservation;
      if (page.paginationKey === undefined || !this.sameKey(page.paginationKey, key) ||
        original.requestScalar !== observation.requestScalar || original.startScalar !== observation.startScalar ||
        original.endScalarExclusive !== observation.endScalarExclusive)
        throw new Error('PAGINATION_PAGE_OBSERVATION_CHANGED');
    } else {
      page.paginationKey = draft.key;
      page.paginationObservation = observation;
    }
    if (input.chapterStartRequest === undefined || page.endScalar <= input.lastVisibleScalar ||
      input.partialDocument || !draft.isCanonicalPrefixForChapterStart(input.chapterStartRequest)) {
      return { draft, completed: false };
    }
    this.index.recordChapter({ key, contentScalarLength: input.contentScalarLength,
      pageStartScalars: draft.pageStartScalars() });
    return { draft: undefined, completed: true };
  }

  adjacentTarget(direction: ReaderPageTurnDirection, page: ReaderAdjacentPageEvidence): ReaderPageTurnTarget | undefined {
    if (direction === 'next') {
      const draft = this.draft;
      const knownNext = draft?.matches(page.currentKey()) === true ?
        draft.nextRequestForPageStart(page.startScalar) : undefined;
      if (knownNext !== undefined) return new ReaderPageTurnTarget(page.chapterIndex, knownNext);
      if (page.endScalar <= page.lastVisibleScalar()) return new ReaderPageTurnTarget(page.chapterIndex, page.endScalar);
      const nextChapter = page.window.adjacentChapterIndex(page.chapterIndex, 1);
      return nextChapter === undefined ? undefined : new ReaderPageTurnTarget(nextChapter, 0);
    }

    const key = page.currentKey();
    const previousChapterIndex = page.window.adjacentChapterIndex(page.chapterIndex, -1);
    const observed = this.draft?.matches(key) === true ? this.draft.observationForPageStart(page.startScalar) : undefined;
    const containingPage = this.exactContainingPage(key, page);
    if (observed !== undefined) {
      const previousRequest = this.draft?.previousRequestForPageStart(page.startScalar);
      if (previousRequest !== undefined) return new ReaderPageTurnTarget(page.chapterIndex, previousRequest);
    }
    if (containingPage === undefined) {
      const prefix = this.draft;
      const previousRequest = prefix !== undefined && prefix.matches(key) ?
        prefix.previousRequestForPageStart(page.startScalar) : undefined;
      if (previousRequest !== undefined) {
        return new ReaderPageTurnTarget(page.chapterIndex, previousRequest);
      }
      if (page.chapterStartsAtPage?.() === true && previousChapterIndex !== undefined) {
        const candidatePreviousKey = page.chapterKey(previousChapterIndex);
        if (candidatePreviousKey !== undefined && candidatePreviousKey.layoutSignature === key.layoutSignature) {
          const prevLast = this.index.findLastPage(candidatePreviousKey);
          if (prevLast !== undefined) {
            return new ReaderPageTurnTarget(prevLast.key.chapterIndex, prevLast.startScalar);
          }
        }
      }
      return undefined;
    }
    const candidatePreviousKey = containingPage.pageIndex === 0 && previousChapterIndex !== undefined ?
      page.chapterKey(previousChapterIndex) : undefined;
    const previousChapterKey = candidatePreviousKey !== undefined &&
      candidatePreviousKey.layoutSignature === key.layoutSignature ? candidatePreviousKey : null;
    const previous = this.index.findPreviousPage(key, page.startScalar, previousChapterKey);
    return previous.kind === 'page' ?
      new ReaderPageTurnTarget(previous.page.key.chapterIndex, previous.page.startScalar) : undefined;
  }

  unindexedPreviousChapter(page: ReaderAdjacentPageEvidence, firstChapterStart: number | undefined): number | undefined {
    if (firstChapterStart === undefined || page.startScalar > firstChapterStart) return page.chapterIndex;
    return page.window.adjacentChapterIndex(page.chapterIndex, -1);
  }

  /** Returns a boundary only from the Host's admitted physical-page evidence. */
  knownBoundary(direction: ReaderPageTurnDirection, page: ReaderAdjacentPageEvidence,
    firstParagraphStart: () => number | undefined): 'start' | 'end' | undefined {
    if (direction === 'next') {
      return page.endScalar > page.lastVisibleScalar() && page.window.adjacentChapterIndex(page.chapterIndex, 1) === undefined
        ? 'end' : undefined;
    }
    const previousChapterIndex = page.window.adjacentChapterIndex(page.chapterIndex, -1);
    const containingPage = this.exactContainingPage(page.currentKey(), page);
    if (containingPage !== undefined) {
      return containingPage.pageIndex === 0 && previousChapterIndex === undefined ? 'start' : undefined;
    }
    if (previousChapterIndex !== undefined) return undefined;
    const first = firstParagraphStart();
    return first !== undefined && page.startScalar <= first ? 'start' : undefined;
  }

  private exactContainingPage(key: ReadingPaginationKey, page: ReaderAdjacentPageEvidence): ReadingIndexedPage | undefined {
    const indexed = this.index.findContainingPage(key, page.startScalar);
    if (indexed === undefined || indexed.startScalar !== page.startScalar) return undefined;
    if (indexed.endScalarExclusive === page.endScalar) return indexed;
    if (page.endScalar < indexed.endScalarExclusive) {
      const gap = page.gapText?.(page.endScalar, indexed.endScalarExclusive);
      if (gap !== undefined && gap.trim().length === 0) return indexed;
    }
    return undefined;
  }

  sameKey(left: ReadingPaginationKey, right: ReadingPaginationKey): boolean {
    return left.sourceId === right.sourceId && left.bookId === right.bookId &&
      left.chapterIndex === right.chapterIndex && left.layoutSignature === right.layoutSignature &&
      left.contentVersion === right.contentVersion;
  }
}

export type ReaderPagePreparationAttempt = 'begun' | 'retry' | 'abandon' | 'wait';

export interface ReaderPagePreparationPort {
  renderWorkBlocked: () => boolean;
  laneBlocked: () => boolean;
  ready: (direction: ReaderPageTurnDirection) => boolean;
  prepare: (direction: ReaderPageTurnDirection) => ReaderPagePreparationAttempt;
  idle: () => void;
  captureCurrent: () => (() => boolean);
}

const RETRY_BASE_MS = 250;
const RETRY_MAX_MS = 2000;
const RETRY_LIMIT = 16;

/** Orders speculative page preparation. The view supplies measurement and
 * texture work, and owns the selection and generation of every real page. */
export class ReaderPagePreparationQueue {
  private directions: ReaderPageTurnDirection[] = [];
  private retryTimer: number = -1;
  private retryCount: number = 0;
  private readonly schedule: (run: () => void, delayMs: number) => number;
  private readonly cancel: (timer: number) => void;

  constructor(schedule: (run: () => void, delayMs: number) => number = setTimeout,
    cancel: (timer: number) => void = clearTimeout) {
    this.schedule = schedule;
    this.cancel = cancel;
  }

  reset(first?: ReaderPageTurnDirection): void {
    this.directions = first === undefined ? [] : [first, first === 'next' ? 'previous' : 'next'];
  }

  contains(direction: ReaderPageTurnDirection): boolean {
    return this.directions.indexOf(direction) >= 0;
  }

  hasQueued(): boolean {
    return this.directions.length > 0;
  }

  append(direction: ReaderPageTurnDirection): void {
    this.directions.push(direction);
  }

  restoreFront(direction: ReaderPageTurnDirection): void {
    if (!this.contains(direction)) this.directions.unshift(direction);
  }

  prioritize(direction: ReaderPageTurnDirection): void {
    this.remove(direction);
    this.directions.unshift(direction);
  }

  promoteQueued(direction: ReaderPageTurnDirection): void {
    if (this.directions.indexOf(direction) > 0) this.prioritize(direction);
  }

  remove(direction: ReaderPageTurnDirection): void {
    this.directions = this.directions.filter((entry: ReaderPageTurnDirection): boolean => entry !== direction);
  }

  drain(port: ReaderPagePreparationPort): void {
    if (port.renderWorkBlocked()) return;
    for (;;) {
      if (port.laneBlocked()) return;
      const direction = this.directions.shift();
      if (direction === undefined) { port.idle(); return; }
      if (port.ready(direction)) continue;
      const outcome = port.prepare(direction);
      if (outcome === 'wait') return;
      if (outcome === 'abandon') continue;
      if (outcome === 'begun') { this.cancelRetry(); return; }
      this.retry(direction, port);
      return;
    }
  }

  private retry(direction: ReaderPageTurnDirection, port: ReaderPagePreparationPort): void {
    // Cold entry can pop a direction while initial restore still owns the
    // measurement lane. Retain the original request through bounded backoff.
    this.directions.unshift(direction);
    if (this.retryTimer >= 0) return;
    const count = this.retryCount;
    if (count >= RETRY_LIMIT) {
      this.reset();
      this.retryCount = 0;
      return;
    }
    const delay = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * Math.pow(2, count));
    this.retryCount = count + 1;
    const isCurrent = port.captureCurrent();
    this.retryTimer = this.schedule((): void => {
      this.retryTimer = -1;
      if (!isCurrent()) {
        this.reset();
        this.retryCount = 0;
        return;
      }
      this.drain(port);
    }, delay);
  }

  cancelRetry(): void {
    if (this.retryTimer < 0) return;
    this.cancel(this.retryTimer);
    this.retryTimer = -1;
    this.retryCount = 0;
  }
}
