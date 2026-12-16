/**
 * Pure, feature-local index of measured physical reading pages.
 *
 * Reader Core remains the durable owner of the current Unicode-scalar anchor.
 * This index answers layout-dependent page-boundary questions only. In
 * particular, an in-session back stack is never used as pagination truth.
 */

/** Every layout fact that can change the physical page boundaries. */
export type ReadingPaginationLayoutFacts = {
  readonly deviceForm: 'phone' | 'tablet';
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly fontFamily: string;
  readonly fontWeight: string;
  readonly fontSize: number;
  readonly fontScale: number;
  readonly lineHeight: number;
  readonly topInset: number;
  readonly bottomInset: number;
  readonly leftInset: number;
  readonly rightInset: number;
  readonly titleLineHeight: number;
  readonly titleToBodySpacing: number;
  readonly paragraphSpacing: number;
  readonly paragraphIndent: number;
  readonly letterSpacing: number;
  readonly textAlignment: 'start' | 'justify';
  readonly writingMode: string;
};

/**
 * Creates a deterministic, explicit signature for one ArkUI pagination layout.
 * Callers must not replace this with a viewport-only or device-only key.
 */
export function createReadingPaginationLayoutSignature(
  facts: ReadingPaginationLayoutFacts,
): string {
  requireNonBlank(facts.fontFamily, 'fontFamily');
  requireNonBlank(facts.fontWeight, 'fontWeight');
  requireNonBlank(facts.writingMode, 'writingMode');
  if (facts.textAlignment !== 'start' && facts.textAlignment !== 'justify') {
    throw new Error('textAlignment must be start or justify');
  }
  requirePositiveFinite(facts.viewportWidth, 'viewportWidth');
  requirePositiveFinite(facts.viewportHeight, 'viewportHeight');
  requirePositiveFinite(facts.fontSize, 'fontSize');
  requirePositiveFinite(facts.fontScale, 'fontScale');
  requirePositiveFinite(facts.lineHeight, 'lineHeight');
  requireNonNegativeFinite(facts.topInset, 'topInset');
  requireNonNegativeFinite(facts.bottomInset, 'bottomInset');
  requireNonNegativeFinite(facts.leftInset, 'leftInset');
  requireNonNegativeFinite(facts.rightInset, 'rightInset');
  requireNonNegativeFinite(facts.titleLineHeight, 'titleLineHeight');
  requireNonNegativeFinite(facts.titleToBodySpacing, 'titleToBodySpacing');
  requireNonNegativeFinite(facts.paragraphSpacing, 'paragraphSpacing');
  requireNonNegativeFinite(facts.paragraphIndent, 'paragraphIndent');
  requireFinite(facts.letterSpacing, 'letterSpacing');
  return [
    'reader-layout-v2',
    `device=${facts.deviceForm}`,
    `viewport=${canonicalNumber(facts.viewportWidth)}x${canonicalNumber(facts.viewportHeight)}`,
    `font=${facts.fontFamily}`,
    `weight=${facts.fontWeight}`,
    `size=${canonicalNumber(facts.fontSize)}`,
    `scale=${canonicalNumber(facts.fontScale)}`,
    `line=${canonicalNumber(facts.lineHeight)}`,
    `insets=${canonicalNumber(facts.topInset)},${canonicalNumber(facts.rightInset)},` +
      `${canonicalNumber(facts.bottomInset)},${canonicalNumber(facts.leftInset)}`,
    `title=${canonicalNumber(facts.titleLineHeight)},${canonicalNumber(facts.titleToBodySpacing)}`,
    `paragraph=${canonicalNumber(facts.paragraphSpacing)},${canonicalNumber(facts.paragraphIndent)}`,
    `letter=${canonicalNumber(facts.letterSpacing)}`,
    `align=${facts.textAlignment}`,
    `writing=${facts.writingMode}`,
  ].join('|');
}

/** Stable version derived from the actual materialized UTF-16 chapter body. */
export function deriveReadingContentVersion(content: string): string {
  if (typeof content !== 'string') {
    throw new Error('content must be a string');
  }
  let fnv = 0x811C9DC5;
  let mixed = 0x9E3779B9;
  for (let index = 0; index < content.length; index += 1) {
    const codeUnit = content.charCodeAt(index);
    fnv = Math.imul(fnv ^ codeUnit, 0x01000193) >>> 0;
    mixed = Math.imul(mixed ^ codeUnit, 0x5F356495) >>> 0;
    mixed = (mixed ^ (mixed >>> 13)) >>> 0;
  }
  return `reader-content-v1:utf16=${content.length}:fnv=${hex32(fnv)}:mix=${hex32(mixed)}`;
}

/**
 * Identity of one chapter pagination manifest.
 *
 * `layoutSignature` must change whenever any pagination-affecting fact changes
 * (viewport, font, line height, spacing, margins, writing mode, and so on).
 * `contentVersion` must change whenever the materialized chapter text changes.
 */
export type ReadingPaginationKey = {
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex: number;
  readonly layoutSignature: string;
  readonly contentVersion: string;
};

/** A complete measured manifest for one chapter under one exact key. */
export type ReadingPaginationChapter = {
  readonly key: ReadingPaginationKey;
  readonly contentScalarLength: number;
  readonly pageStartScalars: number[];
};

/** One physical page, expressed entirely in Core-compatible scalar offsets. */
export type ReadingIndexedPage = {
  readonly key: ReadingPaginationKey;
  readonly pageIndex: number;
  readonly startScalar: number;
  readonly endScalarExclusive: number;
};

/** One exact page observation in a continuous measurement run. */
export type ReadingPaginationPrefixObservation = {
  readonly requestScalar: number;
  readonly startScalar: number;
  readonly endScalarExclusive: number;
};

/**
 * Exact measured run of one chapter before its complete manifest exists.
 *
 * This is pagination truth, not navigation history: a forward page starts from
 * the preceding real page's end request. A backward page ends at the earlier
 * of the first page's request and rendered start, preserving original shaped
 * lines and paragraph delimiters. A run may begin at a restored or searched
 * anchor and expand both ways. Only a run originally beginning at chapter head
 * and never prepended may later become a canonical complete manifest.
 * Re-observing an already measured page is accepted only when all three scalar
 * boundaries are identical, so moving backward cannot erase or extend the
 * measured frontier.
 */
export class ReadingPaginationPrefix {
  readonly key: ReadingPaginationKey;
  // Prepended pages arrive strictly descending and are pushed here in reverse
  // so both prepend and append stay O(1) while logical index order remains
  // strictly increasing in both `requestScalar` and `startScalar`.
  private readonly prependedReversed: ReadingPaginationPrefixObservation[] = [];
  private readonly appended: ReadingPaginationPrefixObservation[] = [];

  constructor(key: ReadingPaginationKey, first: ReadingPaginationPrefixObservation) {
    validateKey(key);
    validatePrefixObservation(first);
    this.key = copyKey(key);
    this.appended.push(copyPrefixObservation(first));
  }

  matches(key: ReadingPaginationKey): boolean {
    validateKey(key);
    return sameKey(this.key, key);
  }

  private length(): number {
    return this.prependedReversed.length + this.appended.length;
  }

  private observationAt(index: number): ReadingPaginationPrefixObservation {
    const prependedCount = this.prependedReversed.length;
    if (index < prependedCount) {
      return this.prependedReversed[prependedCount - 1 - index];
    }
    return this.appended[index - prependedCount];
  }

  nextRequestScalar(): number {
    return this.appended[this.appended.length - 1].endScalarExclusive;
  }

  startsAtRequest(requestScalar: number): boolean {
    validateAnchor(requestScalar);
    return this.observationAt(0).requestScalar === requestScalar;
  }

  /** Local backward pagination never proves the chapter-head page grid. */
  isCanonicalPrefixForChapterStart(chapterStartRequest: number): boolean {
    return this.startsAtRequest(chapterStartRequest) && this.prependedReversed.length === 0;
  }

  /** The exact original measurement bounds, without exposing stored facts. */
  observationForRequest(requestScalar: number): ReadingPaginationPrefixObservation | undefined {
    validateAnchor(requestScalar);
    const index = this.exactRequestIndex(requestScalar);
    return index < 0 ? undefined : copyPrefixObservation(this.observationAt(index));
  }

  observationForPageStart(startScalar: number): ReadingPaginationPrefixObservation | undefined {
    const index = this.exactPageStartIndex(startScalar);
    return index < 0 ? undefined : copyPrefixObservation(this.observationAt(index));
  }

  /**
   * Admits an exact re-observation or one adjoining real page on either side.
   * A jump, overlap, changed boundary, or unmeasured request is rejected.
   */
  admit(observation: ReadingPaginationPrefixObservation): boolean {
    validatePrefixObservation(observation);
    const requestMatch = this.exactRequestIndex(observation.requestScalar);
    if (requestMatch >= 0) {
      return samePrefixObservation(this.observationAt(requestMatch), observation);
    }
    const startMatch = this.exactPageStartIndex(observation.startScalar);
    if (startMatch >= 0) {
      const known = this.observationAt(startMatch);
      if (known.endScalarExclusive === observation.endScalarExclusive &&
        observation.requestScalar >= known.requestScalar &&
        observation.requestScalar <= known.startScalar) {
        return true;
      }
    }
    const first = this.observationAt(0);
    if (observation.endScalarExclusive === Math.min(first.requestScalar, first.startScalar)) {
      this.prependedReversed.push(copyPrefixObservation(observation));
      return true;
    }
    const last = this.appended[this.appended.length - 1];
    if (observation.requestScalar !== last.endScalarExclusive ||
      observation.startScalar < observation.requestScalar ||
      observation.startScalar <= last.startScalar ||
      observation.endScalarExclusive <= observation.requestScalar) {
      return false;
    }
    this.appended.push(copyPrefixObservation(observation));
    return true;
  }

  /** Exact request anchor that originally produced the page before `start`. */
  previousRequestForPageStart(startScalar: number): number | undefined {
    const index = this.exactPageStartIndex(startScalar);
    return index > 0 ? this.observationAt(index - 1).requestScalar : undefined;
  }

  /** Exact original request for the known page following `start`. */
  nextRequestForPageStart(startScalar: number): number | undefined {
    const index = this.exactPageStartIndex(startScalar);
    return index >= 0 && index + 1 < this.length() ? this.observationAt(index + 1).requestScalar : undefined;
  }

  /** Whether this continuous measured prefix already contains `anchor`. */
  containsAnchor(anchorScalar: number): boolean {
    const index = this.pageIndexAtOrBefore(anchorScalar);
    return index >= 0 && anchorScalar < this.observationAt(index).endScalarExclusive;
  }

  /**
   * Exact request that produced the page before the page containing `anchor`.
   * This is derived from continuous layout observations, never navigation
   * history. The first measured page intentionally has no predecessor here.
   */
  previousRequestForAnchor(anchorScalar: number): number | undefined {
    const index = this.pageIndexAtOrBefore(anchorScalar);
    return index > 0 && anchorScalar < this.observationAt(index).endScalarExclusive ?
      this.observationAt(index - 1).requestScalar : undefined;
  }

  /** Local array offset, not a chapter-wide ordinal unless canonical. */
  pageIndexAtOrBefore(anchorScalar: number): number {
    validateAnchor(anchorScalar);
    return indexAtOrBefore(this.length(), anchorScalar,
      (index: number): number => this.observationAt(index).startScalar);
  }

  pageStartScalarAt(index: number): number | undefined {
    if (!Number.isSafeInteger(index) || index < 0 || index >= this.length()) {
      return undefined;
    }
    return this.observationAt(index).startScalar;
  }

  private exactRequestIndex(requestScalar: number): number {
    const index = indexAtOrBefore(this.length(), requestScalar,
      (i: number): number => this.observationAt(i).requestScalar);
    return index >= 0 && this.observationAt(index).requestScalar === requestScalar ? index : -1;
  }

  private exactPageStartIndex(startScalar: number): number {
    const index = this.pageIndexAtOrBefore(startScalar);
    return index >= 0 && this.observationAt(index).startScalar === startScalar ? index : -1;
  }

  pageStartScalars(): number[] {
    const starts: number[] = [];
    for (let index = this.prependedReversed.length - 1; index >= 0; index -= 1) {
      starts.push(this.prependedReversed[index].startScalar);
    }
    for (const observation of this.appended) {
      starts.push(observation.startScalar);
    }
    return starts;
  }
}

/**
 * Result of asking for the physical page before an arbitrary persisted anchor.
 *
 * `manifestRequired` is fail-closed: the caller must measure that exact key
 * before retrying. Passing `null` as the previous chapter key means that the
 * current chapter is the first chapter in TOC order.
 */
export type ReadingPreviousPageLookup =
  | { readonly kind: 'page'; readonly page: ReadingIndexedPage }
  | { readonly kind: 'manifestRequired'; readonly key: ReadingPaginationKey }
  | { readonly kind: 'bookStart' };

function chapterLayoutKey(key: ReadingPaginationKey): string {
  return JSON.stringify([key.sourceId, key.bookId, key.chapterIndex, key.layoutSignature]);
}

export class ReadingPaginationIndex {
  private readonly chapters = new Map<string, ReadingPaginationChapter>();
  private activeMeasurementGeneration: number = 0;
  private activeMeasurementSelection: number = -1;

  /** A hidden measurement tree and its selection are admitted atomically.
   * Results may only publish while this exact lease is still current. Layout,
   * content, selection and lifecycle changes revoke it through one path.
   */
  beginMeasurement(selection: number): number {
    this.invalidateMeasurement();
    this.activeMeasurementSelection = selection;
    return this.activeMeasurementGeneration;
  }

  invalidateMeasurement(): void {
    this.activeMeasurementGeneration += 1;
    this.activeMeasurementSelection = -1;
  }

  finishMeasurement(): void { this.activeMeasurementSelection = -1; }
  measurementGeneration(): number { return this.activeMeasurementGeneration; }
  measurementSelection(): number { return this.activeMeasurementSelection; }
  isMeasurementCurrent(generation: number, selection: number): boolean {
    return this.activeMeasurementSelection >= 0 && generation === this.activeMeasurementGeneration &&
      selection === this.activeMeasurementSelection;
  }

  /**
   * Records a complete set of physical page starts for one chapter.
   *
   * A new content version replaces the older version for the same chapter and
   * layout. Other layout signatures remain separately keyed and cannot be
   * mistaken for the active layout.
   */
  recordChapter(chapter: ReadingPaginationChapter): void {
    validateChapter(chapter);
    this.chapters.set(chapterLayoutKey(chapter.key), { key: copyKey(chapter.key),
      contentScalarLength: chapter.contentScalarLength, pageStartScalars: chapter.pageStartScalars.slice() });
  }

  has(key: ReadingPaginationKey): boolean {
    validateKey(key);
    return this.findStored(key) !== undefined;
  }

  /**
   * Finds the physical page containing an arbitrary scalar anchor.
   *
   * Anchors before the first renderable scalar resolve to the first page;
   * stale anchors at or beyond chapter EOF resolve to the final page. Exact
   * page-start anchors belong to the page that starts there.
   */
  findContainingPage(key: ReadingPaginationKey, anchorScalar: number): ReadingIndexedPage | undefined {
    validateKey(key);
    validateAnchor(anchorScalar);
    const chapter = this.findStored(key);
    if (chapter === undefined) {
      return undefined;
    }
    return pageAt(chapter, containingPageIndex(chapter.pageStartScalars, anchorScalar));
  }

  findLastPage(key: ReadingPaginationKey): ReadingIndexedPage | undefined {
    validateKey(key);
    const chapter = this.findStored(key);
    if (chapter === undefined) {
      return undefined;
    }
    return pageAt(chapter, chapter.pageStartScalars.length - 1);
  }

  /**
   * Resolves the physical page before `anchorScalar` without session history.
   *
   * At the first page of a chapter, `previousChapterKey` is supplied from TOC
   * order. If its manifest is already indexed, the previous chapter's final
   * page is returned; otherwise the exact manifest that must be measured is
   * returned to the caller.
   */
  findPreviousPage(
    key: ReadingPaginationKey,
    anchorScalar: number,
    previousChapterKey: ReadingPaginationKey | null,
  ): ReadingPreviousPageLookup {
    validateKey(key);
    validateAnchor(anchorScalar);
    if (previousChapterKey !== null) {
      validatePreviousChapterKey(key, previousChapterKey);
    }

    const chapter = this.findStored(key);
    if (chapter === undefined) {
      return { kind: 'manifestRequired', key: copyKey(key) };
    }

    const currentPageIndex = containingPageIndex(chapter.pageStartScalars, anchorScalar);
    if (currentPageIndex > 0) {
      return { kind: 'page', page: pageAt(chapter, currentPageIndex - 1) };
    }

    if (previousChapterKey === null) {
      return { kind: 'bookStart' };
    }

    const previousChapter = this.findStored(previousChapterKey);
    if (previousChapter === undefined) {
      return { kind: 'manifestRequired', key: copyKey(previousChapterKey) };
    }
    return {
      kind: 'page',
      page: pageAt(previousChapter, previousChapter.pageStartScalars.length - 1),
    };
  }

  /** Invalidates one exact layout-and-content manifest. */
  invalidate(key: ReadingPaginationKey): boolean {
    validateKey(key);
    return this.findStored(key) !== undefined && this.chapters.delete(chapterLayoutKey(key));
  }

  /** Invalidates all versions and layouts of one chapter. */
  invalidateChapter(sourceId: string, bookId: string, chapterIndex: number): number {
    validateIdentity(sourceId, bookId);
    validateChapterIndex(chapterIndex);
    return this.removeMatching((key: ReadingPaginationKey): boolean =>
      key.sourceId === sourceId && key.bookId === bookId && key.chapterIndex === chapterIndex);
  }

  /**
   * Retains only the bounded native reading-session chapter window.
   *
   * This is intentionally not an LRU. The caller supplies the exact
   * previous/current/next TOC identities owned by the active session.
   */
  retainChapterWindow(sourceId: string, bookId: string, chapterIndexes: number[]): number {
    validateIdentity(sourceId, bookId);
    for (const chapterIndex of chapterIndexes) {
      validateChapterIndex(chapterIndex);
    }
    return this.removeMatching((key: ReadingPaginationKey): boolean =>
      key.sourceId === sourceId && key.bookId === bookId && chapterIndexes.indexOf(key.chapterIndex) < 0);
  }

  /** Invalidates one layout across all indexed chapters of a book. */
  invalidateLayout(sourceId: string, bookId: string, layoutSignature: string): number {
    validateIdentity(sourceId, bookId);
    requireNonBlank(layoutSignature, 'layoutSignature');
    return this.removeMatching((key: ReadingPaginationKey): boolean =>
      key.sourceId === sourceId && key.bookId === bookId && key.layoutSignature === layoutSignature);
  }

  /** Invalidates every indexed layout and chapter for one book. */
  invalidateBook(sourceId: string, bookId: string): number {
    validateIdentity(sourceId, bookId);
    return this.removeMatching((key: ReadingPaginationKey): boolean =>
      key.sourceId === sourceId && key.bookId === bookId);
  }

  clear(): void {
    this.chapters.clear();
  }

  private findStored(key: ReadingPaginationKey): ReadingPaginationChapter | undefined {
    const chapter = this.chapters.get(chapterLayoutKey(key));
    return chapter?.key.contentVersion === key.contentVersion ? chapter : undefined;
  }

  private removeMatching(predicate: (key: ReadingPaginationKey) => boolean): number {
    let removed = 0;
    for (const [key, chapter] of this.chapters) {
      if (predicate(chapter.key)) {
        this.chapters.delete(key);
        removed += 1;
      }
    }
    return removed;
  }
}

function pageAt(chapter: ReadingPaginationChapter, pageIndex: number): ReadingIndexedPage {
  const nextPageIndex = pageIndex + 1;
  return {
    key: copyKey(chapter.key),
    pageIndex,
    startScalar: chapter.pageStartScalars[pageIndex],
    endScalarExclusive: nextPageIndex < chapter.pageStartScalars.length ?
      chapter.pageStartScalars[nextPageIndex] : chapter.contentScalarLength,
  };
}

function containingPageIndex(pageStarts: number[], anchorScalar: number): number {
  return Math.max(0, indexAtOrBefore(pageStarts.length, anchorScalar, (index: number): number => pageStarts[index]));
}

function indexAtOrBefore(length: number, anchor: number, pageStart: (index: number) => number): number {
  let low = 0;
  let high = length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (pageStart(middle) <= anchor) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}

function validateChapter(chapter: ReadingPaginationChapter): void {
  validateKey(chapter.key);
  if (!Number.isSafeInteger(chapter.contentScalarLength) || chapter.contentScalarLength < 0) {
    throw new RangeError('contentScalarLength must be a non-negative safe integer');
  }
  if (chapter.pageStartScalars.length === 0) {
    throw new Error('pageStartScalars must contain at least one physical page');
  }

  let previous = -1;
  for (const start of chapter.pageStartScalars) {
    if (!Number.isSafeInteger(start) || start < 0) {
      throw new RangeError('pageStartScalars must contain non-negative safe integers');
    }
    if (start <= previous) {
      throw new Error('pageStartScalars must be strictly increasing');
    }
    if (chapter.contentScalarLength === 0 ? start !== 0 : start >= chapter.contentScalarLength) {
      throw new RangeError('pageStartScalars contains a start outside chapter content');
    }
    previous = start;
  }
}

function validateKey(key: ReadingPaginationKey): void {
  validateIdentity(key.sourceId, key.bookId);
  validateChapterIndex(key.chapterIndex);
  requireNonBlank(key.layoutSignature, 'layoutSignature');
  requireNonBlank(key.contentVersion, 'contentVersion');
}

function validateIdentity(sourceId: string, bookId: string): void {
  requireNonBlank(sourceId, 'sourceId');
  requireNonBlank(bookId, 'bookId');
}

function validateChapterIndex(chapterIndex: number): void {
  if (!Number.isSafeInteger(chapterIndex) || chapterIndex < 0) {
    throw new RangeError('chapterIndex must be a non-negative safe integer');
  }
}

function validateAnchor(anchorScalar: number): void {
  if (!Number.isSafeInteger(anchorScalar) || anchorScalar < 0) {
    throw new RangeError('anchorScalar must be a non-negative safe integer');
  }
}

function validatePrefixObservation(observation: ReadingPaginationPrefixObservation): void {
  validateAnchor(observation.requestScalar);
  validateAnchor(observation.startScalar);
  validateAnchor(observation.endScalarExclusive);
  // A restored anchor can fall inside an original shaped line. The first
  // page retains that entire line; adjoining pages still reject overlap in
  // admit(). Never accept a page ending before the requested position.
  if (observation.endScalarExclusive <= observation.requestScalar) {
    throw new RangeError('prefix endScalarExclusive must follow requestScalar');
  }
  if (observation.endScalarExclusive <= observation.startScalar) {
    throw new RangeError('prefix endScalarExclusive must follow startScalar');
  }
}

function validatePreviousChapterKey(
  current: ReadingPaginationKey,
  previous: ReadingPaginationKey,
): void {
  validateKey(previous);
  if (current.sourceId !== previous.sourceId || current.bookId !== previous.bookId) {
    throw new Error('previousChapterKey must identify the same book');
  }
  if (current.layoutSignature !== previous.layoutSignature) {
    throw new Error('previousChapterKey must use the same layoutSignature');
  }
  if (current.chapterIndex === previous.chapterIndex) {
    throw new Error('previousChapterKey must identify a different chapter');
  }
}

function requireNonBlank(value: string, field: string): void {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`${field} must be a non-blank string`);
  }
}

function requirePositiveFinite(value: number, field: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${field} must be a positive finite number`);
  }
}

function requireNonNegativeFinite(value: number, field: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${field} must be a non-negative finite number`);
  }
}

function requireFinite(value: number, field: string): void {
  if (!Number.isFinite(value)) {
    throw new RangeError(`${field} must be a finite number`);
  }
}

function canonicalNumber(value: number): string {
  return Object.is(value, -0) ? '0' : value.toString();
}

function hex32(value: number): string {
  return value.toString(16).padStart(8, '0');
}

function sameKey(left: ReadingPaginationKey, right: ReadingPaginationKey): boolean {
  return sameChapterLayout(left, right) && left.contentVersion === right.contentVersion;
}

function sameChapterLayout(left: ReadingPaginationKey, right: ReadingPaginationKey): boolean {
  return left.sourceId === right.sourceId && left.bookId === right.bookId &&
    left.chapterIndex === right.chapterIndex && left.layoutSignature === right.layoutSignature;
}

function copyKey(key: ReadingPaginationKey): ReadingPaginationKey {
  return {
    sourceId: key.sourceId,
    bookId: key.bookId,
    chapterIndex: key.chapterIndex,
    layoutSignature: key.layoutSignature,
    contentVersion: key.contentVersion,
  };
}

function copyPrefixObservation(
  observation: ReadingPaginationPrefixObservation,
): ReadingPaginationPrefixObservation {
  return {
    requestScalar: observation.requestScalar,
    startScalar: observation.startScalar,
    endScalarExclusive: observation.endScalarExclusive,
  };
}

function samePrefixObservation(
  left: ReadingPaginationPrefixObservation,
  right: ReadingPaginationPrefixObservation,
): boolean {
  return left.requestScalar === right.requestScalar && left.startScalar === right.startScalar &&
    left.endScalarExclusive === right.endScalarExclusive;
}
