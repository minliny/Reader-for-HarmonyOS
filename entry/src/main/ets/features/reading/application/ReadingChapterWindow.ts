import { registerReadingEntryMemoryRelease } from './ReadingEntryHandoff';
import type { ReadingGatewayRuntime } from './ReadingGatewayRuntime';
import type { ReaderDirectoryTargetProof } from '../../../common/reading/ReaderDirectoryTargetProof';
import { readingChapterLayoutMap, readingChapterTextIdentity } from './ReadingSurfaceLayoutMap.ts';
import type { RemoteReadingPositionContext, RemoteReadingPositionMigration } from '../../../common/reading/RemoteReadingPositionMigration';
import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import type {
  ReadingDocumentRange,
  ReadingSessionChapter,
  ReadingSessionImage,
} from '../../../common/reading/ReadingSessionChapter';

export type { ReadingSessionChapter, ReadingSessionImage };

/** Geometry from Core's bounded immutable local-image header projection.
 * Actual locator/path validation still belongs to LocalEpubResourceHost before I/O. */
export function hasKnownReadingImageGeometry(image: ReadingSessionImage): boolean {
  return hasImmutableLocalReadingImageSource(image.source) &&
    Number.isSafeInteger(image.intrinsicWidth) && image.intrinsicWidth > 0 && image.intrinsicWidth <= 4096 &&
    Number.isSafeInteger(image.intrinsicHeight) && image.intrinsicHeight > 0 && image.intrinsicHeight <= 4096 &&
    image.intrinsicWidth * image.intrinsicHeight <= 4 * 1024 * 1024;
}

/** Core uses padded URL-safe Base64 for both locator segments. Older Host
 * callers also supply unpadded tokens. Full hash/path decoding remains in the
 * existing platform resource adapter before archive access. */
export function hasImmutableLocalReadingImageSource(source: string): boolean {
  return /^reader-local-(epub|mobi):\/\/bG9jYWw6[A-Za-z0-9_-]{86}(?:==)?\/[A-Za-z0-9_-]+={0,2}$/.test(source);
}

/** Keep the historical body in the window without adding it to the readable directory. */
export function readingChapterWindowOrder(entries: LocalReadingTocEntry[], resumeOnlyChapterIndex?: number): number[] {
  return entries.filter((entry: LocalReadingTocEntry): boolean =>
    entry.navigable !== false || entry.index === resumeOnlyChapterIndex)
    .map((entry: LocalReadingTocEntry): number => entry.index);
}

/**
 * Bounded current chapter plus the three TOC neighbours in each direction.
 *
 * This mirrors Legado's ReadBook working set. It is not a general cache: a
 * current-chapter change immediately evicts every body outside the six TOC
 * neighbours, and it owns no persistence, retry policy, or background queue.
 */
export class ReadingChapterWindow {
  private readonly neighbourBytes: number;
  private readonly estimateBytes: (chapter: ReadingSessionChapter) => number;
  private sourceId: string = '';
  private bookId: string = '';
  private chapterOrder: number[] = [];
  private chapterPositions: Map<number, number> = new Map();
  private currentChapterIndex: number = -1;
  private chapters: ReadingSessionChapter[] = [];
  private resumeOnlyChapterIndex: number | undefined;

  constructor(neighbourBytes: number = 4 * 1024 * 1024,
    estimateBytes: (chapter: ReadingSessionChapter) => number = readingChapterRetainedBytes) {
    if (!Number.isSafeInteger(neighbourBytes) || neighbourBytes < 0) throw new Error('invalid neighbour byte budget');
    this.neighbourBytes = neighbourBytes;
    this.estimateBytes = estimateBytes;
  }

  configure(sourceId: string, bookId: string, chapterOrder: number[], resumeOnlyChapterIndex?: number): void {
    requireNonBlank(sourceId, 'sourceId');
    requireNonBlank(bookId, 'bookId');
    const sameIdentity = this.sourceId === sourceId && this.bookId === bookId;
    const sameOrder = sameChapterOrder(this.chapterOrder, chapterOrder);
    if (resumeOnlyChapterIndex !== undefined && !chapterOrder.includes(resumeOnlyChapterIndex))
      throw new Error('resume chapter must belong to the retained current window');
    if (sameIdentity && sameOrder && this.resumeOnlyChapterIndex === resumeOnlyChapterIndex) {
      return;
    }
    const positions = buildChapterPositions(chapterOrder);
    this.sourceId = sourceId;
    this.bookId = bookId;
    this.chapterOrder = chapterOrder.slice();
    this.chapterPositions = positions;
    this.resumeOnlyChapterIndex = resumeOnlyChapterIndex;
    this.currentChapterIndex = -1;
    this.chapters = [];
  }

  setCurrent(chapter: ReadingSessionChapter): void {
    if (chapter.sourceCorrectionRequired === true) throw new Error('source content correction requires foreground reading');
    this.validateChapter(chapter);
    this.requireKnownChapter(chapter.chapterIndex);
    if (this.resumeOnlyChapterIndex !== undefined && chapter.chapterIndex !== this.resumeOnlyChapterIndex) {
      this.chapterOrder = this.chapterOrder.filter(index => index !== this.resumeOnlyChapterIndex);
      this.chapterPositions = buildChapterPositions(this.chapterOrder);
      this.resumeOnlyChapterIndex = undefined;
    }
    this.upsert(chapter);
    this.currentChapterIndex = chapter.chapterIndex;
    this.pruneToCurrentWindow();
  }

  admitNeighbour(chapter: ReadingSessionChapter): boolean {
    if (chapter.chapterIndex === this.resumeOnlyChapterIndex) return false;
    if (chapter.sourceCorrectionRequired === true) return false;
    this.validateChapter(chapter);
    if (this.currentChapterIndex < 0) {
      return false;
    }
    const currentPosition = this.positionOf(this.currentChapterIndex);
    const chapterPosition = this.positionOf(chapter.chapterIndex);
    if (chapterPosition < 0 || Math.abs(chapterPosition - currentPosition) > 3) {
      return false;
    }
    this.upsert(chapter);
    this.pruneToCurrentWindow();
    return this.chapters.some((retained: ReadingSessionChapter): boolean => retained.chapterIndex === chapter.chapterIndex);
  }

  get(chapterIndex: number): ReadingSessionChapter | undefined {
    for (const chapter of this.chapters) {
      if (chapter.chapterIndex === chapterIndex) {
        return copyChapter(chapter);
      }
    }
    return undefined;
  }

  previous(): ReadingSessionChapter | undefined {
    return this.neighbour(-1);
  }

  next(): ReadingSessionChapter | undefined {
    return this.neighbour(1);
  }

  currentIndex(): number { return this.currentChapterIndex; }

  retainedChapterIndexes(): number[] {
    return this.chapters.map((chapter: ReadingSessionChapter): number => chapter.chapterIndex);
  }

  contains(chapterIndex: number): boolean {
    return chapterIndex !== this.resumeOnlyChapterIndex && this.chapterPositions.has(chapterIndex);
  }

  position(chapterIndex: number): number {
    if (chapterIndex === this.resumeOnlyChapterIndex) return -1;
    const position = this.positionOf(chapterIndex);
    const resumePosition = this.resumeOnlyChapterIndex === undefined ? -1 : this.positionOf(this.resumeOnlyChapterIndex);
    return position >= 0 && resumePosition >= 0 && position > resumePosition ? position - 1 : position;
  }

  adjacentChapterIndex(chapterIndex: number, delta: number): number | undefined {
    const position = this.positionOf(chapterIndex);
    let target = position + delta;
    const resumePosition = this.resumeOnlyChapterIndex === undefined ? -1 : this.positionOf(this.resumeOnlyChapterIndex);
    if (position >= 0 && chapterIndex !== this.resumeOnlyChapterIndex && resumePosition >= 0 &&
      (delta > 0 && position < resumePosition && target >= resumePosition ||
        delta < 0 && position > resumePosition && target <= resumePosition)) target += delta > 0 ? 1 : -1;
    return position >= 0 && target >= 0 && target < this.chapterOrder.length ?
      this.chapterOrder[target] : undefined;
  }

  /** Native image handles still reachable from the bounded chapter set. */
  retainedImages(): ReadingSessionImage[] {
    const retained: ReadingSessionImage[] = [];
    for (const chapter of this.chapters) {
      for (const image of chapter.images) {
        retained.push(copyImage(image));
      }
    }
    return retained;
  }

  clear(): void {
    this.currentChapterIndex = -1;
    this.chapters = [];
  }

  private neighbour(delta: number): ReadingSessionChapter | undefined {
    if (this.currentChapterIndex < 0) {
      return undefined;
    }
    const target = this.adjacentChapterIndex(this.currentChapterIndex, delta);
    return target === undefined ? undefined : this.get(target);
  }

  private upsert(chapter: ReadingSessionChapter): void {
    for (let index = 0; index < this.chapters.length; index += 1) {
      if (this.chapters[index].chapterIndex === chapter.chapterIndex) {
        this.chapters[index] = copyChapter(chapter);
        return;
      }
    }
    this.chapters.push(copyChapter(chapter));
  }

  private pruneToCurrentWindow(): void {
    const currentPosition = this.positionOf(this.currentChapterIndex);
    this.chapters = this.chapters.filter((chapter: ReadingSessionChapter): boolean => {
      const position = this.positionOf(chapter.chapterIndex);
      return position >= 0 && Math.abs(position - currentPosition) <= 3;
    });
    // This is a reading-window policy, not an LRU cache: nearest TOC
    // neighbours win, with forward reading first at equal distance. The
    // admitted current chapter is never evicted to make room for speculation.
    const neighbours = this.chapters.filter((chapter: ReadingSessionChapter): boolean =>
      chapter.chapterIndex !== this.currentChapterIndex).sort((left: ReadingSessionChapter, right: ReadingSessionChapter): number => {
      const a = this.positionOf(left.chapterIndex) - currentPosition;
      const b = this.positionOf(right.chapterIndex) - currentPosition;
      return Math.abs(a) - Math.abs(b) || b - a;
    });
    const retained = new Set<number>([this.currentChapterIndex]);
    let bytes = 0;
    for (const chapter of neighbours) {
      const size = this.estimateBytes(chapter);
      if (bytes + size > this.neighbourBytes) continue;
      bytes += size;
      retained.add(chapter.chapterIndex);
    }
    this.chapters = this.chapters.filter((chapter: ReadingSessionChapter): boolean => retained.has(chapter.chapterIndex));
  }

  private validateChapter(chapter: ReadingSessionChapter): void {
    if (chapter.sourceId !== this.sourceId || chapter.bookId !== this.bookId) {
      throw new Error('reading chapter does not belong to the configured session');
    }
    requireNonBlank(chapter.chapterTitle, 'chapterTitle');
    if (typeof chapter.content !== 'string') throw new Error('content must be a string');
    requireNonBlank(chapter.contentVersion, 'contentVersion');
    if (!Number.isSafeInteger(chapter.chapterIndex) || chapter.chapterIndex < 0) {
      throw new Error('chapterIndex must be a non-negative safe integer');
    }
  }

  private requireKnownChapter(chapterIndex: number): void {
    if (this.positionOf(chapterIndex) < 0) {
      throw new Error('reading chapter is not present in TOC order');
    }
  }

  private positionOf(chapterIndex: number): number {
    return this.chapterPositions.get(chapterIndex) ?? -1;
  }
}

/** Conservative DTO/native-image estimate for optional chapter retention. */
export function readingChapterRetainedBytes(chapter: ReadingSessionChapter): number {
  let bytes = 256 + 2 * (chapter.sourceId.length + chapter.bookId.length + chapter.chapterTitle.length +
    (chapter.chapterUrl?.length ?? 0) + chapter.content.length + chapter.contentVersion.length +
    (chapter.bodyVersion?.length ?? 0) + (chapter.processingVersion?.length ?? 0));
  for (const item of chapter.images) {
    bytes += 128 + 2 * (item.source.length + (item.baseUrl?.length ?? 0) + item.fileUri.length + item.revision.length);
    if (item.pixelMap !== undefined || (item.state === 'ready' && item.fileUri.length > 0)) {
      const pixels = (item.displayWidth ?? item.intrinsicWidth) * (item.displayHeight ?? item.intrinsicHeight);
      if (!Number.isSafeInteger(pixels) || pixels <= 0) return Number.POSITIVE_INFINITY;
      bytes += pixels * 4;
    }
  }
  const migration = chapter.positionMigration;
  if (migration !== undefined) {
    bytes += 256 + 2 * ((migration.reason?.length ?? 0) + migration.previousBodyVersion.length +
      migration.bodyVersion.length + migration.previousProcessingVersion.length + migration.processingVersion.length);
    for (const anchor of migration.anchors) bytes += 64 + anchor.id.length * 2;
    const progress = migration.progress;
    if (progress !== undefined) bytes += 128 + 2 * (progress.sourceId.length + progress.bookId.length +
      (progress.locationRevision?.length ?? 0) + (progress.bodyVersion?.length ?? 0) + (progress.processingVersion?.length ?? 0));
  }
  return bytes;
}

function copyChapter(chapter: ReadingSessionChapter): ReadingSessionChapter {
  return {
    ...chapter,
    documentRange: chapter.documentRange === undefined ? undefined : { ...chapter.documentRange },
    textLayoutIdentity: readingChapterTextIdentity(chapter),
    images: chapter.images.map(copyImage),
    positionMigration: chapter.positionMigration === undefined ? undefined : { ...chapter.positionMigration,
      anchors: chapter.positionMigration.anchors.map((anchor) => ({ ...anchor })),
      progress: chapter.positionMigration.progress === undefined ? undefined : { ...chapter.positionMigration.progress } },
  };
}

function copyImage(image: ReadingSessionImage): ReadingSessionImage {
  return { ...image };
}

function buildChapterPositions(chapterOrder: number[]): Map<number, number> {
  if (chapterOrder.length === 0) throw new Error('chapterOrder must contain at least one chapter');
  const positions = new Map<number, number>();
  for (let position = 0; position < chapterOrder.length; position += 1) {
    const index = chapterOrder[position];
    if (!Number.isSafeInteger(index) || index < 0) throw new Error('chapterOrder must contain non-negative safe integers');
    if (positions.has(index)) throw new Error('chapterOrder must not contain duplicate chapters');
    positions.set(index, position);
  }
  return positions;
}

function sameChapterOrder(left: number[], right: number[]): boolean {
  if (left.length !== right.length) {
    return false;
  }
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) {
      return false;
    }
  }
  return true;
}

function requireNonBlank(value: string, field: string): void {
  if (value.trim().length === 0) {
    throw new Error(`${field} must be a non-blank string`);
  }
}
import type { image } from '@kit.ImageKit';

/** The visible view owns decoded handles. Expanding the same Core document
 * retains matching handles without transferring ownership to the process cache. */
export function retainReadingEntryImageHandles(full: ReadingSessionChapter, previous: ReadingSessionChapter): ReadingSessionChapter {
  if (full.sourceId !== previous.sourceId || full.bookId !== previous.bookId || full.chapterIndex !== previous.chapterIndex ||
    full.bodyVersion !== previous.bodyVersion || full.processingVersion !== previous.processingVersion ||
    full.contentVersion !== previous.contentVersion) throw new Error('entry image ownership scope mismatch');
  return { ...full, textLayoutIdentity: readingChapterTextIdentity(full), images: full.images.map((image: ReadingSessionImage): ReadingSessionImage =>
    previous.images.find((old: ReadingSessionImage): boolean => old.startScalar === image.startScalar &&
      old.endScalar === image.endScalar && old.source === image.source && old.baseUrl === image.baseUrl) ?? image) };
}

/** Shared cache admission for chapter acquisition and the presentation's loading policy. */
export function readingChapterMatchesDirectoryProof(chapter: ReadingSessionChapter,
  context: RemoteReadingPositionContext): boolean {
  const proof = context.directoryTargetProof;
  return proof !== undefined && chapter.catalogRevision !== undefined &&
    chapter.catalogRevision === proof.catalogRevision && chapter.sourceId === proof.sourceId &&
    chapter.bookId === proof.bookId && chapter.chapterIndex === proof.chapterIndex &&
    chapter.documentRange === undefined && chapter.positionMigration === undefined &&
    chapter.sourceCorrectionRequired !== true &&
    (context.bodyVersion === undefined && context.processingVersion === undefined && context.anchors.length === 0 ||
      chapter.bodyVersion === context.bodyVersion && chapter.processingVersion === context.processingVersion &&
        context.bodyVersion !== undefined && context.processingVersion !== undefined);
}

function documentBytes(chapter: ReadingSessionChapter): number {
  // Text plus the lazily shared UTF-16/scalar maps, not native textures.
  return readingChapterRetainedBytes(chapter) + chapter.content.length * 10;
}

/** One process-owned reading data window. Page remounts own observers and
 * native images; this owner only retains immutable text and image descriptors.
 * Uses the existing +/-3 chapter policy, not a second eviction algorithm. */
export class ReadingSessionDocuments {
  private readonly window: ReadingChapterWindow = new ReadingChapterWindow(4 * 1024 * 1024, documentBytes);
  private sourceId: string = '';
  private bookId: string = '';
  private valid: (() => boolean) | undefined;

  configure(sourceId: string, bookId: string, order: number[], valid: () => boolean): void {
    if (!valid()) return;
    const same = sourceId === this.sourceId && bookId === this.bookId && this.valid?.() === true;
    const previous = same ? this.window.retainedChapterIndexes().map((i: number): ReadingSessionChapter | undefined => this.window.get(i)) : [];
    const current = same ? this.window.currentIndex() : -1;
    if (!same) this.clear();
    this.sourceId = sourceId; this.bookId = bookId; this.valid = valid;
    this.window.configure(sourceId, bookId, order);
    const body = previous.find((c: ReadingSessionChapter | undefined): boolean => c?.chapterIndex === current);
    if (body !== undefined && this.window.contains(current)) {
      this.window.setCurrent(body);
      for (const chapter of previous) if (chapter !== undefined && chapter.chapterIndex !== current) this.window.admitNeighbour(chapter);
    }
  }

  /** A first remote session can extend one cold reader's catalog without
   * granting its old speculative bodies new request-context proof. Another
   * book's process window is outside that reader's ownership. */
  configureOwnedCatalogWithoutBodies(sourceId: string, bookId: string, order: number[], valid: () => boolean): void {
    if (this.sourceId !== sourceId || this.bookId !== bookId) return;
    this.window.clear();
    this.configure(sourceId, bookId, order, valid);
  }

  read(sourceId: string, bookId: string, chapterIndex: number,
    context?: RemoteReadingPositionContext): ReadingSessionChapter | undefined {
    if (!this.matches(sourceId, bookId)) return undefined;
    const chapter = this.window.get(chapterIndex);
    if (chapter === undefined) return undefined;
    if (context !== undefined) {
      if (context.directoryTargetProof === undefined ?
        chapter.bodyVersion !== context.bodyVersion || chapter.processingVersion !== context.processingVersion :
        !readingChapterMatchesDirectoryProof(chapter, context)) return undefined;
      const count = readingChapterLayoutMap(chapter).scalarCount();
      if (context.anchors.some((anchor): boolean => !Number.isSafeInteger(anchor.offset) || anchor.offset < 0 || anchor.offset > count))
        throw new Error('READING_POSITION_SCOPE_MISMATCH');
    }
    return chapter;
  }

  admit(chapter: ReadingSessionChapter, foreground: boolean): void {
    // Partial entry ranges belong to the range consumer. A full chapter read
    // must never hit a partial DTO merely because its chapter index matches.
    if (chapter.documentRange !== undefined && (chapter.documentRange.startScalar !== 0 ||
      chapter.documentRange.endScalar !== chapter.documentRange.totalScalars)) return;
    if (!this.matches(chapter.sourceId, chapter.bookId) || !this.window.contains(chapter.chapterIndex)) return;
    if (chapter.bodyVersion === undefined || chapter.processingVersion === undefined || chapter.content.trim().length === 0) return;
    const body: ReadingSessionChapter = { ...chapter, directoryTargetProof: undefined,
      textLayoutIdentity: readingChapterTextIdentity(chapter),
      // Decoded handles and file leases stay exclusively in the view owner.
      images: chapter.images.map((item: ReadingSessionImage): ReadingSessionImage => ({ ...item, state: 'pending', pixelMap: undefined, fileUri: '' })) };
    if (documentBytes(body) > 16 * 1024 * 1024) {
      if (foreground) this.window.clear();
      return;
    }
    if (foreground) this.window.setCurrent(body);
    else this.window.admitNeighbour(body);
  }

  private matches(sourceId: string, bookId: string): boolean {
    if (this.valid?.() !== true) { this.clear(); return false; }
    return this.sourceId === sourceId && this.bookId === bookId;
  }
  clear(): void { this.window.clear(); this.valid = undefined; this.sourceId = ''; this.bookId = ''; }
}

const owners: WeakMap<object, ReadingSessionDocuments> = new WeakMap();
export function readingSessionDocuments(runtime: ReadingGatewayRuntime): ReadingSessionDocuments {
  let owner = owners.get(runtime);
  if (owner === undefined) {
    owner = new ReadingSessionDocuments(); owners.set(runtime, owner);
    const retained = owner;
    registerReadingEntryMemoryRelease(runtime, (): void => retained.clear());
  }
  return owner;
}

export function findReusableReadingWindowChapter(
  window: ReadingChapterWindow,
  chapterIndex: number,
  forceRefresh: boolean = false,
  context?: RemoteReadingPositionContext,
): ReadingSessionChapter | undefined {
  const cached = window.get(chapterIndex);
  if (cached !== undefined &&
    cached.sourceCorrectionRequired !== true && cached.documentRange === undefined && !forceRefresh &&
    (context === undefined || (context.directoryTargetProof === undefined ?
      cached.bodyVersion === context.bodyVersion && cached.processingVersion === context.processingVersion :
      readingChapterMatchesDirectoryProof(cached, context)))) {
    return cached;
  }
  return undefined;
}

/** Reuse a complete, version-compatible chapter for reading and TTS. The gateway stays lazy on a hit. */
export async function readReadingWindowChapter(
  window: ReadingChapterWindow,
  chapterIndex: number,
  load: () => Promise<ReadingSessionChapter>,
  forceRefresh: boolean = false,
  context?: RemoteReadingPositionContext,
): Promise<ReadingSessionChapter> {
  return findReusableReadingWindowChapter(window, chapterIndex, forceRefresh, context) ?? load();
}
