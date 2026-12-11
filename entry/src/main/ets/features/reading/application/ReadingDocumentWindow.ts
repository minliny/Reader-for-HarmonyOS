import type { JsonObject } from '@reader/core-harmony';
import type { ReadingGatewayRuntime } from './ReadingGatewayRuntime';
import { hasKnownReadingImageGeometry, hasImmutableLocalReadingImageSource, type ReadingSessionChapter,
  type ReadingSessionImage } from './ReadingChapterWindow';
import { deriveReadingContentVersion } from './ReadingPaginationIndex';
import { canonicalReadingImageBaseUrl } from '../../../common/ReadingImageIdentity';
import { prepareReadingChapterLayoutMap, readingChapterLayoutMap, readingChapterTextIdentity, ReadingSurfaceLayoutMap,
  type ReadingChapterText, type ReadingDocumentRange } from './ReadingSurfaceLayoutMap';
import { prepareReadingParagraphUtf16Ranges, type ReadingParagraphBoundaryMode, type ReadingParagraphUtf16Range } from './ReadingParagraphProjection';
import { decodeRemotePositionScope, type RemoteReadingPositionScope } from '../../../common/reading/RemoteReadingPositionMigration';

/** Explicitly a range, never a fake complete ReadingSessionChapter. */
export type ReadingDocumentWindow = {
  readonly scope: RemoteReadingPositionScope;
  readonly startScalar: number;
  readonly endScalar: number;
  readonly totalScalars: number;
  readonly content: string;
  readonly baseUrl: string;
  readonly images: ReadingSessionImage[];
  readonly layout: ReadingDocumentWindowLayout;
  readonly isCurrent: () => boolean;
};

/** Reuses the existing Unicode boundary mapping; no virtual indentation slots
 * or window-relative offsets can escape into Core's chapter position space. */
export class ReadingDocumentWindowLayout {
  private readonly map: ReadingSurfaceLayoutMap;
  private readonly start: number;
  constructor(content: string, startScalar: number) {
    this.start = integer(startScalar);
    this.map = new ReadingSurfaceLayoutMap(content);
  }
  scalarForUtf16(offset: number): number { return this.start + this.map.scalarForUtf16(offset); }
  utf16ForScalar(offset: number): number { return this.map.utf16ForScalar(offset - this.start); }
  endScalar(): number { return this.start + this.map.scalarCount(); }
  slice(start: number, end: number): string { return this.map.sliceByScalar(start - this.start, end - this.start); }
}

export async function readReadingDocumentWindow(runtime: ReadingGatewayRuntime, scope: RemoteReadingPositionScope,
  startScalar: number, scalarLimit: number, isCurrent: () => boolean): Promise<ReadingDocumentWindow | undefined> {
  integer(startScalar); integer(scalarLimit);
  if (scalarLimit === 0 || scalarLimit > 65536) throw new Error('invalid document window limit');
  if (runtime.supportsCoreCapability?.('reading.document.window.v1') !== true) return undefined;
  const contentValid = runtime.readingEntryPreparations?.().captureContentValidity(scope.sourceId, scope.bookId);
  const current = (): boolean => isCurrent() && contentValid?.() !== false;
  if (!current()) throw new Error('reading document window was cancelled');
  const result = await runtime.request('reading.document.window', {
    sourceId: scope.sourceId, bookId: scope.bookId, chapterIndex: scope.chapterIndex, startScalar, scalarLimit,
    positionContext: { bodyVersion: scope.bodyVersion, processingVersion: scope.processingVersion,
      anchors: [{ id: 'window', offset: startScalar }] },
  }, { shouldCancel: (): boolean => !current() });
  if (!current()) throw new Error('reading document window was cancelled');
  const data = result.data;
  if (data['sourceId'] !== scope.sourceId || data['bookId'] !== scope.bookId || data['chapterIndex'] !== scope.chapterIndex)
    throw new Error('reading document window identity mismatch');
  if (data['kind'] === 'missing') {
    if (data['reason'] !== 'documentMissing' && data['reason'] !== 'sourceSwitchPending' &&
      data['reason'] !== 'directoryNodeNotReadable') throw new Error('invalid document window miss');
    return undefined;
  }
  if (data['kind'] !== 'ready') throw new Error('invalid document window result');
  const actual = decodeRemotePositionScope(data['positionScope']);
  if (actual === undefined || actual.sourceId !== scope.sourceId || actual.bookId !== scope.bookId ||
    actual.chapterIndex !== scope.chapterIndex || actual.bodyVersion !== scope.bodyVersion ||
    actual.processingVersion !== scope.processingVersion) throw new Error('reading document window scope mismatch');
  const start = integer(data['startScalar']), end = integer(data['endScalar']), total = integer(data['totalScalars']);
  if (start > startScalar || end < startScalar || end < start || end > total ||
    (end === start && start !== total) || data['hasMore'] !== (end < total) || end - start > scalarLimit + 8192)
    throw new Error('reading document window range mismatch');
  const baseUrl = data['baseUrl'];
  if (typeof baseUrl !== 'string') throw new Error('reading document window base URL missing');
  if (!Array.isArray(data['blocks']) || data['blocks'].length > 128) throw new Error('invalid reading document window blocks');
  const projected = await materializeReadingDocument(data as JsonObject, scope.sourceId, baseUrl, current, start);
  if (!current()) throw new Error('reading document window was cancelled');
  const layout = new ReadingDocumentWindowLayout(projected.content, start);
  if (layout.endScalar() !== end) throw new Error('reading document window text length mismatch');
  return { scope: actual, startScalar: start, endScalar: end, totalScalars: total,
    content: projected.content, baseUrl, images: projected.images, layout, isCurrent: current };
}

export type ReadingParagraphWindowDirection = 'before' | 'after';

const MAX_WINDOW_EXPANSION_ITERATIONS = 128;
const MAX_LOOKBEHIND_RETRIES = 32;

/** Extend only the missing original paragraph context, using the existing
 * scanner and version-bound block RPC. An admitted window is retained for the
 * current page preparation; its caller releases unused paragraphs after page
 * admission. This function owns neither a chapter cache nor progress writes.
 * `provenEdges` is false only for the raw initial entry returned by Core. */
export async function extendReadingParagraphWindow(runtime: ReadingGatewayRuntime, chapter: ReadingSessionChapter,
  anchorScalar: number, direction: ReadingParagraphWindowDirection, mode: ReadingParagraphBoundaryMode,
  isCurrent: () => boolean, provenEdges: boolean = true): Promise<ReadingSessionChapter> {
  integer(anchorScalar);
  if (direction !== 'before' && direction !== 'after') throw new Error('invalid paragraph window direction');
  const contentValid = runtime.readingEntryPreparations?.().captureContentValidity(chapter.sourceId, chapter.bookId);
  const current = (): boolean => isCurrent() && contentValid?.() !== false;
  const check = (): void => { if (!current()) throw new Error('reading paragraph window was cancelled'); };
  check();
  const initialMap = await prepareReadingChapterLayoutMap(chapter, current);
  if (!initialMap.containsScalar(anchorScalar)) throw new Error('paragraph window anchor is outside resident range');
  if (chapter.documentRange === undefined) return chapter;
  if (chapter.bodyVersion === undefined || chapter.processingVersion === undefined)
    throw new Error('reading paragraph window scope is missing');
  const scope: RemoteReadingPositionScope = { sourceId: chapter.sourceId, bookId: chapter.bookId,
    chapterIndex: chapter.chapterIndex, bodyVersion: chapter.bodyVersion, processingVersion: chapter.processingVersion };
  const original = chapter.documentRange;
  let working = chapter;
  let startKnown = provenEdges || original.startScalar === 0;
  let endKnown = provenEdges || original.endScalar === original.totalScalars;
  let nextDirection = direction;
  for (let iteration = 0; iteration < MAX_WINDOW_EXPANSION_ITERATIONS; iteration += 1) {
    check();
    const map = await prepareReadingChapterLayoutMap(working, current);
    const start = map.residentStart(), end = map.residentEnd(), total = map.scalarCount();
    const ranges = await prepareReadingParagraphUtf16Ranges(working.content, mode, current);
    check();
    if (ranges === undefined) throw new Error('reading paragraph window was cancelled');
    // Same conservative edge proof as completeReadingParagraphWindow: a raw
    // leading/trailing paragraph may be truncated, including half of CRLF.
    const complete = ranges.filter((_range: ReadingParagraphUtf16Range, index: number): boolean =>
      (startKnown || index > 0) && (endKnown || index < ranges.length - 1));
    const first = complete[0], last = complete[complete.length - 1];
    const firstScalar = first === undefined ? undefined : map.scalarForUtf16(first.startUtf16);
    const lastScalar = last === undefined ? undefined : map.scalarForUtf16(last.endUtf16);
    const anchorUtf16 = map.utf16ForScalar(anchorScalar);
    const containsAnchor = first !== undefined && last !== undefined &&
      (anchorScalar >= (firstScalar as number) || (startKnown && working.content.substring(anchorUtf16, first.startUtf16).trim().length === 0)) &&
      (anchorScalar < (lastScalar as number) || (endKnown && working.content.substring(last.endUtf16, anchorUtf16).trim().length === 0));
    const extendsRequestedEdge = !provenEdges ||
      (direction === 'before' ? (firstScalar !== undefined && firstScalar < anchorScalar) || start === 0 :
        (lastScalar !== undefined && lastScalar > anchorScalar) || end === total);
    if (first !== undefined && last !== undefined && containsAnchor && extendsRequestedEdge) {
      const startUtf16 = startKnown ? 0 : first.startUtf16;
      const endUtf16 = endKnown ? working.content.length : last.endUtf16;
      const admittedStart = map.scalarForUtf16(startUtf16), admittedEnd = map.scalarForUtf16(endUtf16);
      if (provenEdges && (admittedStart > original.startScalar || admittedEnd < original.endScalar))
        throw new Error('paragraph window lost admitted context');
      check();
      return { ...chapter, content: working.content.substring(startUtf16, endUtf16), textLayoutIdentity: undefined,
        documentRange: admittedStart === 0 && admittedEnd === total ? undefined :
          { startScalar: admittedStart, endScalar: admittedEnd, totalScalars: total },
        images: working.images.filter((image: ReadingSessionImage): boolean => image.startScalar >= admittedStart && image.endScalar <= admittedEnd) };
    }
    // A genuinely empty/whitespace-only chapter has no paragraph to shape.
    if (start === 0 && end === total) return { ...working, documentRange: undefined };
    const needBefore = start > 0 && (!startKnown &&
      (firstScalar === undefined || anchorScalar < firstScalar) ||
      provenEdges && direction === 'before' && (firstScalar === undefined || firstScalar >= anchorScalar));
    const needAfter = end < total && (!endKnown &&
      (lastScalar === undefined || anchorScalar >= lastScalar) ||
      provenEdges && direction === 'after' && (lastScalar === undefined || lastScalar <= anchorScalar));
    const before = needBefore && (!needAfter || nextDirection === 'before');
    if (!before && !needAfter) throw new Error('reading paragraph window cannot prove anchor context');
    // One scalar overlap verifies continuity as well as scope. Core may align
    // to a stored block, but every request remains below its 65536 limit.
    let lookBehind = Math.min(start, 8192);
    let fetched: ReadingDocumentWindow | undefined;
    for (let retry = 0; retry < MAX_LOOKBEHIND_RETRIES; retry += 1) {
      const requestStart = before ? start - lookBehind : Math.max(start, end - 1);
      const limit = before ? lookBehind + 1 : 8193;
      fetched = await readReadingDocumentWindow(runtime, scope, requestStart, limit, current);
      check();
      if (fetched === undefined || fetched.totalScalars !== total || fetched.baseUrl !== (chapter.chapterUrl ?? ''))
        break;
      // The 128-part limit can underfill a backwards request in image-rich
      // content. Retry closer to the admitted edge until an overlap exists;
      // never join a disconnected island or interpret underfill as EOF.
      if (!before || fetched.endScalar > start || lookBehind <= 1) break;
      lookBehind = Math.max(1, Math.floor(lookBehind / 2));
    }
    check();
    if (fetched === undefined || !fetched.isCurrent()) throw new Error('reading paragraph window is unavailable');
    if (fetched.totalScalars !== total || fetched.baseUrl !== (chapter.chapterUrl ?? ''))
      throw new Error('reading paragraph window document mismatch');
    if (before ? fetched.startScalar >= start : fetched.endScalar <= end)
      throw new Error('reading paragraph window made no progress');
    const overlapStart = Math.max(start, fetched.startScalar), overlapEnd = Math.min(end, fetched.endScalar);
    if (overlapStart >= overlapEnd || map.sliceByScalar(overlapStart, overlapEnd) !== fetched.layout.slice(overlapStart, overlapEnd))
      throw new Error('reading paragraph window overlap mismatch');
    const images = mergeWindowImages(working.images, fetched.images, overlapStart, overlapEnd);
    const mergedStart = Math.min(start, fetched.startScalar), mergedEnd = Math.max(end, fetched.endScalar);
    if (mergedStart >= start && mergedEnd <= end) {
      throw new Error('reading paragraph window made no progress');
    }
    const content = (mergedStart < start ? fetched.layout.slice(mergedStart, start) : '') + working.content +
      (mergedEnd > end ? fetched.layout.slice(end, mergedEnd) : '');
    if (mergedStart < start) startKnown = mergedStart === 0;
    if (mergedEnd > end) endKnown = mergedEnd === total;
    working = { ...chapter, content, textLayoutIdentity: undefined, images,
      documentRange: { startScalar: mergedStart, endScalar: mergedEnd, totalScalars: total } };
    nextDirection = before ? 'after' : 'before';
  }
  throw new Error('reading paragraph window exceeded expansion limit');
}

function mergeWindowImages(existing: ReadingSessionImage[], incoming: ReadingSessionImage[],
  overlapStart: number, overlapEnd: number): ReadingSessionImage[] {
  const overlapExisting = existing.filter((image: ReadingSessionImage): boolean => image.startScalar >= overlapStart && image.endScalar <= overlapEnd);
  const overlapIncoming = incoming.filter((image: ReadingSessionImage): boolean => image.startScalar >= overlapStart && image.endScalar <= overlapEnd);
  if (overlapExisting.length !== overlapIncoming.length) throw new Error('reading paragraph window image mismatch');
  const images = existing.slice();
  for (const image of incoming) {
    const retained = images.find((candidate: ReadingSessionImage): boolean => candidate.startScalar === image.startScalar);
    if (retained !== undefined) {
      if (retained.endScalar !== image.endScalar || retained.source !== image.source || retained.baseUrl !== image.baseUrl)
        throw new Error('reading paragraph window image mismatch');
    } else images.push(image);
  }
  return images.sort((left: ReadingSessionImage, right: ReadingSessionImage): number => left.startScalar - right.startScalar);
}

function integer(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error('invalid document window integer');
  return value;
}

export type MaterializedReadingDocument = {
  content: string;
  images: ReadingSessionImage[];
  contentVersion: string;
  textLayoutIdentity?: ReadingChapterText;
};

type ImageBlock = {
  source: string;
  startScalar: number;
  endScalar: number;
  imageWidthBasisPoints?: number;
  imageIntrinsicWidth?: number;
  imageIntrinsicHeight?: number;
};

/** Small persisted entry only. Shares the canonical block checks, but has no
 * timers, I/O or async continuations between admission and the first build. */
export function materializePreparedReadingDocument(data: JsonObject, scalarStart: number,
  contentVersion: string, documentRange?: ReadingDocumentRange): MaterializedReadingDocument {
  requireNonNegativeInteger(scalarStart, 'document scalar start');
  const content = data['content'];
  const blocks = data['blocks'];
  if (typeof content !== 'string' || content.length > 131072 || !Array.isArray(blocks) || blocks.length > 128 ||
    contentVersion.length === 0) throw new Error('invalid prepared reading document');
  const lastEnd = blocks.length === 0 ? scalarStart : requireNonNegativeInteger(
    requireObject(blocks[blocks.length - 1], 'reading block')['endScalar'], 'reading block endScalar');
  const range = documentRange ?? { startScalar: scalarStart, endScalar: lastEnd, totalScalars: lastEnd };
  if (range.startScalar !== scalarStart || range.endScalar !== lastEnd || lastEnd - scalarStart > 65536)
    throw new Error('invalid prepared reading block range');
  const text: ReadingChapterText = { content, documentRange:
    range.startScalar === 0 && range.endScalar === range.totalScalars ? undefined : range };
  const map = readingChapterLayoutMap(text);
  if (map.residentEnd() !== lastEnd) throw new Error('invalid prepared reading scalar extent');
  let expectedStart = scalarStart;
  const images: ReadingSessionImage[] = [];
  for (const raw of blocks) {
    const block = requireObject(raw, 'reading block');
    const start = requireNonNegativeInteger(block['startScalar'], 'reading block startScalar');
    const end = requireNonNegativeInteger(block['endScalar'], 'reading block endScalar');
    if (start !== expectedStart || end <= start || end - scalarStart > 65536)
      throw new Error('invalid prepared reading block range');
    if (block['type'] === 'text') {
      const expectedText = block['text'];
      if (typeof expectedText !== 'string' || !map.matchesSliceByScalar(start, end, expectedText)) {
        throw new Error('chapter reading blocks do not match canonical chapter content');
      }
    } else {
      const image = validateBlockProjection(block, map.sliceByScalar(start, end), start, end);
      if (image !== undefined) {
        const pending = pendingReadingImage(image, undefined);
        if (data['sourceId'] !== 'local' || !hasImmutableLocalReadingImageSource(pending.source))
          throw new Error('READING_PREPARED_IMAGE_GEOMETRY_UNAVAILABLE');
        // Unknown geometry does not invalidate other complete text paragraphs
        // in this window. The page assembler waits only if it reaches this image.
        images.push(pending);
      }
    }
    expectedStart = end;
  }
  if (expectedStart !== map.residentEnd()) throw new Error('reading blocks do not cover the complete canonical chapter content');
  return { content, images, contentVersion, textLayoutIdentity: readingChapterTextIdentity(text) };
}

/**
 * The single Harmony projection boundary for local and online chapters.
 * Core owns block parsing and canonical offsets; this function validates that
 * contract and emits pending image anchors. Byte loading is deliberately
 * deferred until pagination reaches that exact anchor.
 */
export async function materializeReadingDocument(
  data: JsonObject,
  sourceId: string,
  baseUrl: string | undefined,
  isCurrent?: () => boolean,
  scalarStart: number = 0,
  admittedContentVersion?: string,
): Promise<MaterializedReadingDocument> {
  assertProjectionCurrent(isCurrent);
  requireNonNegativeInteger(scalarStart, 'document scalar start');
  const content = data['content'];
  if (typeof content !== 'string') {
    throw new Error('chapter content is not a native reading document');
  }
  const blocks = data['blocks'];
  if (blocks !== undefined && !Array.isArray(blocks)) throw new Error('chapter content returned invalid reading blocks');
  if (blocks === undefined && content.indexOf('\uFFFC') >= 0)
    throw new Error('chapter image markers are missing Core block metadata');
  const imageBlocks = Array.isArray(blocks) ? await validateBlocks(content, blocks, scalarStart, isCurrent) : [];
  assertProjectionCurrent(isCurrent);
  if (imageBlocks.length === 0)
    return { content, images: [], contentVersion: admittedContentVersion ?? deriveReadingContentVersion(content) };
  const canonicalBaseUrl = canonicalReadingImageBaseUrl(baseUrl);
  const images: ReadingSessionImage[] = [];
  for (const block of imageBlocks) {
    images.push(pendingReadingImage(block, canonicalBaseUrl));
  }
  const mediaVersion = images.map((image: ReadingSessionImage): string =>
    `${sourceId}:${image.startScalar}:${image.source}:${image.baseUrl ?? ''}` +
      (image.imageWidthBasisPoints !== undefined && image.imageWidthBasisPoints !== 10000 ?
        `:width=${image.imageWidthBasisPoints}` : '') +
      (hasKnownReadingImageGeometry(image) ? `:size=${image.intrinsicWidth}x${image.intrinsicHeight}` : '')).join('|');
  return {
    content,
    images,
    contentVersion: admittedContentVersion ?? (`reader-document-v1:${deriveReadingContentVersion(content)}:` +
      `${deriveReadingContentVersion(mediaVersion)}`),
  };
}

function pendingReadingImage(block: ImageBlock, baseUrl: string | undefined): ReadingSessionImage {
    return {
      source: block.source,
      baseUrl,
      startScalar: block.startScalar,
      endScalar: block.endScalar,
      state: 'pending',
      pixelMap: undefined,
      fileUri: '',
      intrinsicWidth: block.imageIntrinsicWidth ?? 0,
      intrinsicHeight: block.imageIntrinsicHeight ?? 0,
      imageWidthBasisPoints: block.imageWidthBasisPoints,
      revision: 'pending',
    };
}

async function validateBlocks(content: string, values: unknown[], scalarStart: number,
  isCurrent: (() => boolean) | undefined): Promise<ImageBlock[]> {
  const work: ReadingProjectionWork = { remaining: 8192, isCurrent };
  let expectedStart = scalarStart;
  let startUtf16 = 0;
  const images: ImageBlock[] = [];
  for (const raw of values) {
    const block = requireObject(raw, 'reading block');
    const startScalar = requireNonNegativeInteger(block['startScalar'], 'reading block startScalar');
    const endScalar = requireNonNegativeInteger(block['endScalar'], 'reading block endScalar');
    if (startScalar !== expectedStart || endScalar <= startScalar) {
      throw new Error('reading blocks do not form one contiguous canonical scalar projection');
    }
    const endUtf16 = await advanceUtf16ByScalars(content, startUtf16, endScalar - startScalar, work);
    if (endUtf16 < 0) {
      throw new Error('reading blocks do not form one contiguous canonical scalar projection');
    }
    const projectedText = content.substring(startUtf16, endUtf16);
    const image = validateBlockProjection(block, projectedText, startScalar, endScalar);
    if (image !== undefined) images.push(image);
    expectedStart = endScalar;
    startUtf16 = endUtf16;
  }
  if (startUtf16 !== content.length) {
    throw new Error('reading blocks do not cover the complete canonical chapter content');
  }
  return images;
}

function validateBlockProjection(block: JsonObject, projectedText: string, startScalar: number,
  endScalar: number): ImageBlock | undefined {
  if (block['kind'] === 'text') {
    if (typeof block['text'] !== 'string' || projectedText !== block['text'])
      throw new Error('reading text block does not match canonical chapter content');
    return undefined;
  }
  if (block['kind'] === 'image') {
    const source = block['source'];
    if (typeof source !== 'string' || source.trim().length === 0 || endScalar !== startScalar + 1 || projectedText !== '\uFFFC')
      throw new Error('reading image block does not match its canonical object scalar');
    const width = block['imageWidthBasisPoints'];
    if (width !== undefined && (typeof width !== 'number' || !Number.isSafeInteger(width) || width <= 0 || width > 10000))
      throw new Error('reading image width is outside its relative layout contract');
    const intrinsicWidth = block['imageIntrinsicWidth'], intrinsicHeight = block['imageIntrinsicHeight'];
    if ((intrinsicWidth !== undefined || intrinsicHeight !== undefined) &&
      (typeof intrinsicWidth !== 'number' || typeof intrinsicHeight !== 'number' ||
        !Number.isSafeInteger(intrinsicWidth) || !Number.isSafeInteger(intrinsicHeight) ||
        intrinsicWidth <= 0 || intrinsicHeight <= 0 || intrinsicWidth > 4096 || intrinsicHeight > 4096 ||
        intrinsicWidth * intrinsicHeight > 4 * 1024 * 1024))
      throw new Error('reading image intrinsic geometry exceeds its bounded contract');
    return { source, startScalar, endScalar, imageWidthBasisPoints: width as number | undefined,
      imageIntrinsicWidth: intrinsicWidth as number | undefined, imageIntrinsicHeight: intrinsicHeight as number | undefined };
  }
  throw new Error('reading block returned an unsupported kind');
}

function requireObject(value: unknown, context: string): JsonObject {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${context} must be an object`);
  }
  return value as JsonObject;
}

function requireNonNegativeInteger(value: unknown, context: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${context} must be a non-negative safe integer`);
  }
  return value;
}

type ReadingProjectionWork = { remaining: number; isCurrent: (() => boolean) | undefined };

function assertProjectionCurrent(isCurrent: (() => boolean) | undefined): void {
  if (isCurrent?.() === false) throw new Error('reading document projection cancelled');
}

async function advanceUtf16ByScalars(text: string, startUtf16: number, scalarLength: number,
  work: ReadingProjectionWork): Promise<number> {
  let utf16 = startUtf16;
  for (let scalar = 0; scalar < scalarLength; scalar += 1) {
    if (utf16 >= text.length) {
      return -1;
    }
    const point = text.codePointAt(utf16);
    utf16 += point !== undefined && point > 0xFFFF ? 2 : 1;
    if (--work.remaining === 0) {
      work.remaining = 8192;
      await new Promise<void>((resolve): void => { setTimeout(resolve, 0); });
      assertProjectionCurrent(work.isCurrent);
    }
  }
  return utf16;
}
