import type { RemoteReadingPositionContext } from '../../../common/reading/RemoteReadingPositionMigration';
import type { ReaderWidthClass } from '../../../ui/foundation/ReaderWidthClass';
import { retainReadingEntryImageHandles, type ReadingSessionChapter, type ReadingSessionImage } from './ReadingChapterWindow';
import type { ReadingParagraphWindowDirection } from './ReadingDocumentWindow';
import { emptyReadingChapterEnd, ParagraphRange } from './ReadingMeasurementFacts';
import type { ReadingPaginationKey, ReadingPaginationPrefix } from './ReadingPaginationIndex';
import {
  prepareReadingParagraphUtf16Ranges,
  type ReadingParagraphBoundaryMode,
  type ReadingParagraphUtf16Range,
} from './ReadingParagraphProjection';
import {
  prepareReadingChapterLayoutMap,
  readingChapterLayoutMap,
  ReadingSurfaceLayoutMap,
  type ReadingSurfaceLineMetric,
} from './ReadingSurfaceLayoutMap';

export const READER_MEASUREMENT_UNICODE_PROBE = 'A😀B';

const UNICODE_EMPTY_LIMIT = 5;
const TITLE_PENDING_LIMIT = 8;
const LAYOUT_TIMEOUT_MS = 6000;
const NATIVE_LAYOUT_RETRY_LIMIT = 2;

export interface ReadingChapterMeasurementProjection {
  map: ReadingSurfaceLayoutMap;
  ranges: ParagraphRange[];
}

export interface ReadingParagraphWindowProjection extends ReadingChapterMeasurementProjection {
  chapter: ReadingSessionChapter;
}

export interface ReadingEntryExpansionHost {
  firstPagePersistence: () => Promise<void> | undefined;
  boundaryMode: () => ReadingParagraphBoundaryMode;
  admit: (expanded: ReadingSessionChapter, ranges: ParagraphRange[], map: ReadingSurfaceLayoutMap) => void;
}

export interface ReadingMeasurementStart {
  readonly expand: ReadingParagraphWindowDirection | undefined;
  readonly offset: number;
  readonly progress: number;
}

export interface ReadingParagraphWindowLoader {
  loadParagraphWindow(
    chapter: ReadingSessionChapter,
    anchorScalar: number,
    direction: ReadingParagraphWindowDirection,
    mode: ReadingParagraphBoundaryMode,
    isCurrent: () => boolean,
  ): Promise<ReadingSessionChapter>;
}

interface ReaderMeasurementTimer {
  set(delayMs: number, callback: () => void): number;
  clear(handle: number): void;
}

export interface ReaderUnicodeMeasurement {
  readonly count: number;
  readLine(): ReadingSurfaceLineMetric;
}

export interface ReaderTitleMeasurement {
  readonly count: number;
  admit(): void;
}

export interface ReaderMeasurementWindowRecovery {
  mayReload(): boolean;
  offset(): number;
  waitForContentIdle(): Promise<void>;
  reopen(offset: number, context: RemoteReadingPositionContext | undefined): Promise<void>;
  selectionActive(): boolean;
  fail(error: Error): void;
}

export interface ReadingMeasurementDocument {
  readonly content: string;
  readonly map: ReadingSurfaceLayoutMap;
  readonly ranges: ParagraphRange[];
  readonly offset: number;
  readonly requireChapterStart?: boolean;
}

export interface ReadingMeasurementContent {
  prepare(): void;
  presentEmpty(endScalar: number): void;
  hasPreviousPage(): boolean;
  document(): ReadingMeasurementDocument;
  measurePrevious(): void;
  expand(direction: 'before' | 'after'): void;
  measureForward(start: ReadingMeasurementStart): void;
  isContinuous(): boolean;
  presentContinuous(start: ReadingMeasurementStart): void;
}

export interface ReadingMeasurementStartHost {
  isActive(): boolean;
  hasViewport(): boolean;
  isCompleting(): boolean;
  defer(): void;
  captureContent(): ReadingMeasurementContent | undefined;
  retry(error: Error): boolean;
  fail(error: Error): void;
}

export interface ReadingMeasurementLayoutHost {
  isCurrent(): boolean;
  readUnicode(): ReaderUnicodeMeasurement;
  captureTitle(): boolean;
  hasBatch(): boolean;
  consumeBatch(): void;
  trace(message: string): void;
  fail(error: Error): void;
}

interface ReadingReversePageBoundary {
  readonly endScalar: number;
  readonly targetChapterIndex: number;
  readonly originalChapterIndex: number;
  readonly originalChapterOffset: number;
}

/** Only geometry that contributes to the reader's reflow key. */
export interface ReadingWindowLayoutFields {
  readonly widthClass: ReaderWidthClass;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly contentTop: number;
  readonly contentRight: number;
  readonly contentBottom: number;
  readonly contentLeft: number;
  readonly facingChapterWidth: number;
  readonly titleTrackHeightVp: number;
  readonly systemFontScale: number;
}

export interface ReadingWindowLayoutInput {
  readonly layout: ReadingWindowLayoutFields;
  readonly extendIntoCutout: boolean;
  readonly hideNavigationBar: boolean;
}

export interface ReadingWindowReflowHost {
  hasTurnInFlight(): boolean;
  deferForTurn(): void;
  windowLayout(): ReadingWindowLayoutInput;
  captureRestart(): (() => void) | undefined;
  invalidateTurn(): void;
  invalidatePagination(): void;
  applyChrome(): void;
}

export interface ReadingAppearanceRestoreHost {
  isSelectionActive(): boolean;
  layoutSignature(): string;
  isMeasurementCurrent(): boolean;
  resume(): void;
}

function projectParagraph(
  range: ReadingParagraphUtf16Range,
  index: number,
  map: ReadingSurfaceLayoutMap,
): ParagraphRange {
  return new ParagraphRange(`paragraph-${index}-${range.startUtf16}`,
    range.startUtf16, range.endUtf16, map.scalarForUtf16(range.startUtf16),
    map.scalarForUtf16(range.endUtf16));
}

/** Prepare privately. A changed selection must never provide a native layout. */
export async function prepareReadingChapterMeasurement(
  chapter: ReadingSessionChapter,
  boundaryMode: () => ReadingParagraphBoundaryMode,
  isCurrent: () => boolean,
): Promise<ReadingChapterMeasurementProjection> {
  const map = await prepareReadingChapterLayoutMap(chapter, isCurrent);
  const utf16Ranges = await prepareReadingParagraphUtf16Ranges(chapter.content, boundaryMode(), isCurrent);
  if (utf16Ranges === undefined || !isCurrent()) throw new Error('READING_CONTENT_PREPARATION_CANCELLED');
  const ranges: ParagraphRange[] = [];
  for (let index = 0; index < utf16Ranges.length; index += 1) {
    if (index > 0 && index % 512 === 0) {
      await new Promise<void>((resolve): void => { setTimeout(resolve, 0); });
      if (!isCurrent()) throw new Error('READING_CONTENT_PREPARATION_CANCELLED');
    }
    ranges.push(projectParagraph(utf16Ranges[index], index, map));
  }
  if (!isCurrent()) throw new Error('READING_CONTENT_PREPARATION_CANCELLED');
  return { map, ranges };
}

/** Expand an admitted entry after its existing first-page save has settled. */
export function completeReadingEntryWindow(
  completion: Promise<ReadingSessionChapter>,
  currentChapter: ReadingSessionChapter,
  isCurrent: () => boolean,
  host: ReadingEntryExpansionHost,
): Promise<void> {
  return completion.then(async (full: ReadingSessionChapter): Promise<void> => {
    await host.firstPagePersistence();
    await admitExpandedWindow(full, currentChapter, host.boundaryMode, isCurrent,
      (expanded, projection): void => host.admit(expanded, projection.ranges, projection.map));
  });
}

export function lastMeasurableParagraphScalar(
  content: string,
  map: ReadingSurfaceLayoutMap,
  ranges: ParagraphRange[],
): number {
  for (let index = ranges.length - 1; index >= 0; index -= 1) {
    const range = ranges[index];
    for (let scalar = range.endScalar - 1; scalar >= range.startScalar; scalar -= 1) {
      const startUtf16 = map.utf16ForScalar(scalar);
      const endUtf16 = map.utf16ForScalar(scalar + 1);
      if (content.substring(startUtf16, endUtf16).trim().length > 0) return scalar;
    }
  }
  throw new Error('READING_CONTENT_EMPTY');
}

/** Clamp only a presentation offset in the resident window. A request for
 * missing original context is returned before reading any paragraph text. */
export function planForwardReadingMeasurement(
  requested: number,
  content: string,
  map: ReadingSurfaceLayoutMap,
  ranges: ParagraphRange[],
  requireChapterStart: boolean = false,
): ReadingMeasurementStart {
  const scalarCount = map.scalarCount();
  if (requested < map.residentStart()) return { expand: 'before', offset: requested, progress: 0 };
  if (requested >= map.residentEnd() && map.residentEnd() < scalarCount) {
    return { expand: 'after', offset: requested, progress: 0 };
  }
  if (requireChapterStart && map.residentStart() > 0) {
    return { expand: 'before', offset: requested, progress: 0 };
  }
  const last = lastMeasurableParagraphScalar(content, map, ranges);
  const offset = Math.max(ranges[0].startScalar, Math.min(last, requested));
  return { expand: undefined, offset, progress: scalarCount === 0 ? 0 : offset / scalarCount };
}

export function readMeasuredParagraphWindow(
  gateway: ReadingParagraphWindowLoader,
  chapter: ReadingSessionChapter,
  anchor: number,
  direction: ReadingParagraphWindowDirection,
  mode: ReadingParagraphBoundaryMode,
  current: () => boolean,
  admit: (expanded: ReadingSessionChapter, projection: ReadingChapterMeasurementProjection) => void,
  recover: (error: Error) => Promise<void>,
): Promise<void> {
  return gateway.loadParagraphWindow(chapter, anchor, direction, mode, current)
    .then((result: ReadingSessionChapter): Promise<void> =>
      prepareReadingParagraphWindowMeasurement(result, chapter, mode, current, admit))
    .catch(recover);
}

/** A bounded adjacent window never replaces the active measurement after its lease expires. */
export function prepareReadingParagraphWindowMeasurement(
  result: ReadingSessionChapter,
  currentChapter: ReadingSessionChapter,
  mode: ReadingParagraphBoundaryMode,
  isCurrent: () => boolean,
  admit: (expanded: ReadingSessionChapter, projected: ReadingChapterMeasurementProjection) => void,
): Promise<void> {
  return admitExpandedWindow(result, currentChapter, (): ReadingParagraphBoundaryMode => mode, isCurrent, admit);
}

async function admitExpandedWindow(
  result: ReadingSessionChapter,
  currentChapter: ReadingSessionChapter,
  boundaryMode: () => ReadingParagraphBoundaryMode,
  isCurrent: () => boolean,
  admit: (expanded: ReadingSessionChapter, projected: ReadingChapterMeasurementProjection) => void,
): Promise<void> {
  if (!isCurrent()) return;
  const expanded = retainReadingEntryImageHandles(result, currentChapter);
  let projection: ReadingChapterMeasurementProjection;
  try {
    projection = await prepareReadingChapterMeasurement(expanded, boundaryMode, isCurrent);
  } catch (error) {
    if (!isCurrent()) return;
    throw error;
  }
  if (isCurrent()) admit(expanded, projection);
}

/** Retain the page's original paragraphs and at most one bounded neighbour on either side. */
export function projectRetainedReadingParagraphWindow(
  chapter: ReadingSessionChapter,
  ranges: ParagraphRange[],
  pageStart: number,
  pageEnd: number,
  measurementMap: () => ReadingSurfaceLayoutMap,
): ReadingParagraphWindowProjection | undefined {
  const first = ranges.findIndex((range: ParagraphRange): boolean => range.endScalar > pageStart);
  let last = ranges.length - 1;
  while (last >= 0 && ranges[last].startScalar >= pageEnd) last -= 1;
  if (first < 0 || last < first) throw new Error('PAGINATION_PAGE_OUTSIDE_PARAGRAPH_WINDOW');
  const keepFirst = first > 0 && ranges[first - 1].endScalar - ranges[first - 1].startScalar <= 8192 ? first - 1 : first;
  const keepLast = last + 1 < ranges.length && ranges[last + 1].endScalar - ranges[last + 1].startScalar <= 8192 ? last + 1 : last;
  if (keepFirst === 0 && keepLast === ranges.length - 1) return undefined;
  const oldMap = measurementMap();
  const startUtf16 = keepFirst === 0 ? 0 : ranges[keepFirst].startUtf16;
  const endUtf16 = keepLast === ranges.length - 1 ? chapter.content.length : ranges[keepLast].endUtf16;
  const startScalar = oldMap.scalarForUtf16(startUtf16);
  const endScalar = oldMap.scalarForUtf16(endUtf16);
  if (endScalar - startScalar > 32768) return undefined;
  const cropped: ReadingSessionChapter = {
    sourceId: chapter.sourceId,
    bookId: chapter.bookId,
    chapterIndex: chapter.chapterIndex,
    chapterTitle: chapter.chapterTitle,
    chapterUrl: chapter.chapterUrl,
    contentVersion: chapter.contentVersion,
    directoryTargetProof: chapter.directoryTargetProof,
    bodyVersion: chapter.bodyVersion,
    processingVersion: chapter.processingVersion,
    positionMigration: chapter.positionMigration,
    cacheRefreshRequired: chapter.cacheRefreshRequired,
    extractionVia: chapter.extractionVia,
    content: chapter.content.substring(startUtf16, endUtf16),
    textLayoutIdentity: undefined,
    documentRange: { startScalar, endScalar, totalScalars: oldMap.scalarCount() },
    images: chapter.images.filter((image: ReadingSessionImage): boolean =>
      image.startScalar >= startScalar && image.endScalar <= endScalar),
  };
  const map = readingChapterLayoutMap(cropped);
  const retained = ranges.slice(keepFirst, keepLast + 1).map((range: ParagraphRange): ParagraphRange =>
    new ParagraphRange(range.id, range.startUtf16 - startUtf16, range.endUtf16 - startUtf16,
      range.startScalar, range.endScalar));
  return { chapter: cropped, map, ranges: retained };
}

/** Measurement-run validation and retry state. Native observations are
 * requested lazily; the caller still owns controllers and their transfer. */
export class ReaderMeasurementRun {
  private verifiedUnicode: boolean = false;
  private emptyUnicodeAttempts: number = 0;
  private gateAttempts: number = 0;
  private titleLineCount: number = 0;
  private titleAttempts: number = 0;
  private batchParagraph: number = -1;
  private batchLineCount: number = -1;
  private nativeLayoutRetries: number = 0;
  private windowRecoveryAttempts: number = 0;
  private deadline: number = -1;

  private readonly timer: ReaderMeasurementTimer;

  constructor(timer: ReaderMeasurementTimer) {
    this.timer = timer;
  }

  requiresUnicodeProbe(): boolean {
    return !this.verifiedUnicode;
  }

  beginForwardGates(): void {
    this.gateAttempts = 0;
    this.clearTitle();
    this.batchParagraph = -1;
    this.batchLineCount = -1;
  }

  clearTitle(): void {
    this.titleLineCount = 0;
    this.titleAttempts = 0;
  }

  beginNativeLayout(): void {
    if (!this.verifiedUnicode) this.emptyUnicodeAttempts = 0;
  }

  resetSelection(): void {
    this.nativeLayoutRetries = 0;
    this.windowRecoveryAttempts = 0;
  }

  validateUnicode(
    read: () => ReaderUnicodeMeasurement,
    fail: (error: Error) => void,
    trace: (message: string) => void,
  ): boolean {
    if (this.verifiedUnicode) return true;
    let observed: ReaderUnicodeMeasurement;
    try {
      observed = read();
    } catch (_probePending) {
      // An unrelated layout pass can arrive before the probe is bound.
      return false;
    }
    if (observed.count === 0) {
      this.emptyUnicodeAttempts += 1;
      if (this.emptyUnicodeAttempts >= UNICODE_EMPTY_LIMIT) fail(new Error('PAGINATION_UNICODE_PROBE_NO_LINES'));
      return false;
    }
    if (observed.count !== 1) {
      fail(new Error('PAGINATION_INDEX_UNIT_UNSUPPORTED'));
      return false;
    }
    try {
      const metric = observed.readLine();
      const map = new ReadingSurfaceLayoutMap(READER_MEASUREMENT_UNICODE_PROBE);
      const lines = map.linesFromArkUI([metric]);
      if (lines.length !== 1 || metric.startIndex !== 0 || metric.endIndex !== map.utf16Length() ||
        map.utf16Length() !== 4 || map.scalarCount() !== 3 || lines[0].startScalar !== 0 || lines[0].endScalar !== 3) {
        fail(new Error('PAGINATION_INDEX_UNIT_UNSUPPORTED'));
        return false;
      }
      this.verifiedUnicode = true;
      trace('ReadingExperience UTF-16 probe passed: A😀B = 4 UTF-16 / 3 Unicode scalars');
      this.emptyUnicodeAttempts = 0;
      return true;
    } catch (error) {
      fail(error instanceof Error ? error : new Error('PAGINATION_INDEX_UNIT_UNSUPPORTED'));
      return false;
    }
  }

  captureTitle(read: () => ReaderTitleMeasurement, fail: (error: Error) => void): boolean {
    let observed: ReaderTitleMeasurement;
    try {
      observed = read();
    } catch (_titlePending) {
      return this.deferTitle(-2, fail);
    }
    if (observed.count <= 0) return this.deferTitle(-1, fail);
    try {
      observed.admit();
      this.titleLineCount = observed.count;
      this.titleAttempts = 0;
      return true;
    } catch (error) {
      fail(error instanceof Error ? error : new Error('PAGINATION_CHAPTER_TITLE_GEOMETRY_INVALID'));
      return false;
    }
  }

  private deferTitle(lineCount: number, fail: (error: Error) => void): boolean {
    this.titleLineCount = lineCount;
    this.titleAttempts += 1;
    if (this.titleAttempts >= TITLE_PENDING_LIMIT) fail(new Error('PAGINATION_CHAPTER_TITLE_METRICS_UNAVAILABLE'));
    return false;
  }

  paragraphHasLayout(paragraph: number, readLineCount: () => number): boolean {
    this.batchParagraph = paragraph;
    this.batchLineCount = -1;
    try {
      const observed = readLineCount();
      this.batchLineCount = observed;
      return observed > 0;
    } catch (_layoutPending) {
      return false;
    }
  }

  pendingDiagnostic(probeOk: boolean, titleOk: boolean, batchOk: boolean): string | undefined {
    this.gateAttempts += 1;
    const attempt = this.gateAttempts;
    if (attempt !== 1 && attempt !== 3 && attempt !== 10 && attempt % 30 !== 0) return undefined;
    return `ReadingExperience measurement gate pending: attempt=${attempt} ` +
      `probe=${probeOk} title=${titleOk} titleLines=${this.titleLineCount} ` +
      `batch=${batchOk} batchPendingParagraph=${this.batchParagraph} batchPendingLines=${this.batchLineCount}`;
  }

  retryLayout(
    error: Error,
    isSessionActive: () => boolean,
    captureCurrent: () => (() => boolean),
    resume: () => void,
  ): boolean {
    if (error.message !== 'NATIVE_TEXT_LAYOUT_UNAVAILABLE' || this.nativeLayoutRetries >= NATIVE_LAYOUT_RETRY_LIMIT ||
      !isSessionActive()) return false;
    const current = captureCurrent();
    if (!current()) return false;
    this.nativeLayoutRetries += 1;
    this.timer.set(16, (): void => { if (current()) resume(); });
    return true;
  }

  async recoverWindow(
    error: Error,
    chapter: ReadingSessionChapter,
    current: () => boolean,
    host: ReaderMeasurementWindowRecovery,
  ): Promise<void> {
    if (!current()) return;
    if (!host.mayReload() || this.windowRecoveryAttempts >= 2) {
      host.fail(error);
      return;
    }
    this.windowRecoveryAttempts += 1;
    const offset = host.offset();
    const context: RemoteReadingPositionContext | undefined =
      chapter.bodyVersion === undefined || chapter.processingVersion === undefined ? undefined : {
        bodyVersion: chapter.bodyVersion,
        processingVersion: chapter.processingVersion,
        anchors: [{ id: 'requested', offset }],
      };
    if (context === undefined && offset > 0) {
      host.fail(error);
      return;
    }
    try {
      await host.waitForContentIdle();
      if (!current()) return;
      await host.reopen(offset, context);
    } catch (recoveryError) {
      if (host.selectionActive()) host.fail(recoveryError as Error);
    }
  }

  armDeadline(current: () => boolean, fail: (error: Error) => void): void {
    this.cancelDeadline();
    this.deadline = this.timer.set(LAYOUT_TIMEOUT_MS, (): void => {
      if (current()) fail(new Error('PAGINATION_LAYOUT_METRICS_UNAVAILABLE'));
    });
  }

  cancelDeadline(): void {
    if (this.deadline < 0) return;
    this.timer.clear(this.deadline);
    this.deadline = -1;
  }
}

export function createReaderWindowMetricsLayoutKey(
  layout: ReadingWindowLayoutFields,
  extendIntoCutout: boolean,
  hideNavigationBar: boolean,
): string {
  return [
    layout.widthClass,
    layout.viewportWidth,
    layout.viewportHeight,
    layout.contentTop,
    layout.contentRight,
    layout.contentBottom,
    layout.contentLeft,
    layout.facingChapterWidth,
    layout.titleTrackHeightVp,
    layout.systemFontScale,
    extendIntoCutout,
    hideNavigationBar === true,
  ].join('|');
}

/** Owns measurement admission and reflow ordering. The reader still owns the
 * visible page, and its native adapter provides the measurements on demand. */
export class ReadingMeasurementCoordinator {
  private lastWindowLayoutKey: string = '';
  private deferred: boolean = false;
  private invalidateDeferredLayout: boolean = false;
  private readonly run: ReaderMeasurementRun;

  constructor(run: ReaderMeasurementRun) {
    this.run = run;
  }

  begin(host: ReadingMeasurementStartHost): void {
    if (!host.isActive() || !host.hasViewport()) return;
    if (host.isCompleting()) {
      host.defer();
      return;
    }
    const content = host.captureContent();
    if (content === undefined) return;
    try {
      if (content.isContinuous()) {
        const document = content.document();
        const offset = Math.max(0, Math.min(document.offset, document.map.scalarCount()));
        if (offset < document.map.residentStart()) content.expand('before');
        else if (offset > document.map.residentEnd() ||
          (offset === document.map.residentEnd() && offset < document.map.scalarCount())) content.expand('after');
        else content.presentContinuous({ expand: undefined, offset, progress: offset / Math.max(1, document.map.scalarCount()) });
        return;
      }
      content.prepare();
      if (content.hasPreviousPage()) {
        content.measurePrevious();
        return;
      }
      const document = content.document();
      const emptyEnd = emptyReadingChapterEnd(document.content, document.map);
      if (emptyEnd !== undefined) {
        content.presentEmpty(emptyEnd);
        return;
      }
      const start = planForwardReadingMeasurement(
        document.offset,
        document.content,
        document.map,
        document.ranges,
        document.requireChapterStart === true,
      );
      if (start.expand !== undefined) content.expand(start.expand);
      else content.measureForward(start);
    } catch (error) {
      if (!host.retry(error as Error)) host.fail(error as Error);
    }
  }

  captureLayout(host: ReadingMeasurementLayoutHost): void {
    if (!host.isCurrent()) return;
    if (!this.run.validateUnicode((): ReaderUnicodeMeasurement => host.readUnicode(),
      (error: Error): void => host.fail(error), (message: string): void => host.trace(message))) {
      this.reportPending(host, false, true);
      return;
    }
    if (!host.captureTitle()) {
      this.reportPending(host, true, false);
      return;
    }
    if (host.hasBatch()) host.consumeBatch();
  }

  private reportPending(host: ReadingMeasurementLayoutHost, probe: boolean, title: boolean): void {
    const message = this.run.pendingDiagnostic(probe, title, true);
    if (message !== undefined) host.trace(message);
  }

  reverseEnd(
    boundary: ReadingReversePageBoundary,
    map: ReadingSurfaceLayoutMap,
    draft: ReadingPaginationPrefix | undefined,
    key: () => ReadingPaginationKey,
  ): number {
    if (boundary.endScalar >= 0) return boundary.endScalar;
    const known = draft?.matches(key()) === true ? draft.observationForPageStart(boundary.originalChapterOffset) : undefined;
    return boundary.targetChapterIndex === boundary.originalChapterIndex ?
      Math.min(boundary.originalChapterOffset, known?.requestScalar ?? boundary.originalChapterOffset) : map.scalarCount();
  }

  reverseExpansion(map: ReadingSurfaceLayoutMap, endScalar: number, nextRangeIndex: number): 'before' | 'after' | undefined {
    if (endScalar > map.residentEnd()) return 'after';
    return nextRangeIndex < 0 && map.residentStart() > 0 ? 'before' : undefined;
  }

  rememberWindowLayout(input: ReadingWindowLayoutInput): void {
    this.lastWindowLayoutKey = createReaderWindowMetricsLayoutKey(input.layout, input.extendIntoCutout, input.hideNavigationBar);
  }

  deferMeasurement(invalidateLayout: boolean = false): void {
    this.deferred = true;
    this.invalidateDeferredLayout ||= invalidateLayout;
  }

  hasDeferredWork(): boolean { return this.deferred || this.invalidateDeferredLayout; }
  clearDeferredRequest(): void { this.deferred = false; }
  clearDeferredLayoutInvalidation(): void { this.invalidateDeferredLayout = false; }

  resumeDeferred(active: boolean, invalidate: () => void, begin: () => void): void {
    if (!active || !this.deferred) return;
    this.deferred = false;
    if (this.invalidateDeferredLayout) {
      invalidate();
      this.invalidateDeferredLayout = false;
    }
    begin();
  }

  reflowWindow(host: ReadingWindowReflowHost): void {
    if (host.hasTurnInFlight()) {
      host.deferForTurn();
      return;
    }
    const input = host.windowLayout();
    const next = createReaderWindowMetricsLayoutKey(input.layout, input.extendIntoCutout, input.hideNavigationBar);
    if (next === this.lastWindowLayoutKey) {
      host.applyChrome();
      return;
    }
    const restart = host.captureRestart();
    this.lastWindowLayoutKey = next;
    host.invalidateTurn();
    host.invalidatePagination();
    host.applyChrome();
    restart?.();
  }

  restoreAfterAppearanceChange(measuredLayout: string, host: ReadingAppearanceRestoreHost): boolean {
    if (!host.isSelectionActive() || measuredLayout === host.layoutSignature()) return false;
    if (host.isMeasurementCurrent()) host.resume();
    return true;
  }
}

/** The touch exclusion band includes both platform edge gestures and the
 * navigation indicator. Unavailable native values contribute no distance. */
export function readingGestureInset(minimum: number, gesture: number, navigation: number): number {
  return Math.max(minimum, Number.isFinite(gesture) ? gesture : 0, Number.isFinite(navigation) ? navigation : 0);
}
