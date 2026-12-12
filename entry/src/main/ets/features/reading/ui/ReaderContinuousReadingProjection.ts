import type { ReadingSessionChapter, ReadingSessionImage } from '../application/ReadingChapterWindow';
import { readerTtsChapterKey, type ReaderTtsContentVersion, type ReaderTtsState } from '../application/ReaderTtsState';
import type { ParagraphRange } from '../application/ReadingMeasurementFacts';

export interface ReaderContinuousFragmentSpan {
  readonly text: string;
  readonly startScalar: number;
  readonly endScalar: number;
  continuousSpaceBefore?: boolean;
}

export interface ReaderContinuousAnchor {
  index: number;
  progress: number;
}

export interface ReaderContinuousVisibleRange {
  startIndex: number;
  endIndex: number;
  scalar: number;
}

export interface ReaderContinuousHighlight {
  start: number;
  end: number;
}

/** Owns the published fragment references and their scalar/index projection.
 * Native fragment construction and the revision observed by ArkUI are host-owned. */
export class ReaderContinuousReadingProjection<T extends ReaderContinuousFragmentSpan> {
  private items: T[] = [];
  private readonly byStartScalar: Map<number, number> = new Map<number, number>();
  private identity: string = 'continuous:empty';
  private committedChapterIndex: number = -1;
  private title: string = '';
  private layoutKey: string = '';
  private ttsChapterKey: string = '';
  private ttsContentVersion: ReaderTtsContentVersion | undefined = undefined;
  private firstVisible: number = 0;
  private lastVisible: number = 0;

  get fragments(): T[] { return this.items; }
  get chapterIdentity(): string { return this.identity; }
  get chapterIndex(): number { return this.committedChapterIndex; }
  get chapterTitle(): string { return this.title; }
  get geometryKey(): string { return this.layoutKey; }
  get visibleStart(): number { return this.firstVisible; }
  get visibleEnd(): number { return this.lastVisible; }

  project(chapter: ReadingSessionChapter, ranges: ParagraphRange[], retainExisting: boolean,
    imageAtScalar: (startScalar: number) => ReadingSessionImage | undefined,
    createImage: (id: string, image: ReadingSessionImage) => T,
    createText: (id: string, text: string, startScalar: number, endScalar: number) => T): T[] {
    const fragments: T[] = [];
    const retained = new Map<number, T>();
    if (retainExisting) {
      for (const fragment of this.items) retained.set(fragment.startScalar, fragment);
    }
    for (const range of ranges) {
      const existing = retained.get(range.startScalar);
      if (existing !== undefined && existing.endScalar === range.endScalar) {
        fragments.push(existing);
        continue;
      }
      const text = chapter.content.substring(range.startUtf16, range.endUtf16);
      const image = range.endScalar === range.startScalar + 1 && text === '\uFFFC' ?
        imageAtScalar(range.startScalar) : undefined;
      if (image !== undefined && image.endScalar === range.endScalar) {
        fragments.push(createImage(this.imageId(chapter, image), image));
      } else {
        fragments.push(createText(`continuous:${chapter.chapterIndex}:text:${range.startScalar}-${range.endScalar}`,
          text, range.startScalar, range.endScalar));
      }
    }
    return fragments;
  }

  commit(chapter: ReadingSessionChapter, fragments: T[], visibleScalar: number, geometryKey: () => string): void {
    for (let index = 0; index < fragments.length; index += 1) {
      fragments[index].continuousSpaceBefore = index > 0 || (chapter.documentRange?.startScalar ?? 0) > 0;
    }
    this.items = fragments;
    this.byStartScalar.clear();
    for (let index = 0; index < fragments.length; index += 1) {
      this.byStartScalar.set(fragments[index].startScalar, index);
    }
    this.focus(this.indexForScalar(visibleScalar));
    this.identity = `continuous:${JSON.stringify([chapter.sourceId, chapter.bookId, chapter.chapterIndex, chapter.contentVersion])}`;
    this.committedChapterIndex = chapter.chapterIndex;
    this.ttsChapterKey = readerTtsChapterKey(chapter.sourceId, chapter.bookId, chapter.chapterIndex);
    this.ttsContentVersion = chapter.contentVersion;
    this.title = (chapter.documentRange?.startScalar ?? 0) === 0 ? chapter.chapterTitle : '';
    this.layoutKey = geometryKey();
  }

  replaceResolvedImage(chapter: ReadingSessionChapter | undefined, image: ReadingSessionImage,
    create: (id: string, image: ReadingSessionImage) => T): number | undefined {
    if (chapter === undefined || image.state === 'pending') return undefined;
    const index = this.byStartScalar.get(image.startScalar) ?? -1;
    if (index < 0) return undefined;
    const fragment = create(this.imageId(chapter, image), image);
    this.items.splice(index, 1, fragment);
    this.items[index].continuousSpaceBefore = index > 0 || (chapter.documentRange?.startScalar ?? 0) > 0;
    return index;
  }

  /** A batch pixel update keeps every row position and publishes a fresh array. */
  republishFragments(): void {
    this.items = this.items.slice();
  }

  clear(): void {
    this.items = [];
    this.byStartScalar.clear();
    this.identity = 'continuous:empty';
    this.committedChapterIndex = -1;
    this.title = '';
    this.ttsChapterKey = '';
    this.ttsContentVersion = undefined;
  }

  ttsHighlight(state: ReaderTtsState, enabled: boolean): ReaderContinuousHighlight | undefined {
    const start = state.charStart;
    const end = state.charEnd;
    if (!enabled || this.ttsChapterKey.length === 0 || this.ttsChapterKey !== state.chapterKey ||
      this.ttsContentVersion !== state.contentVersion || start === undefined || end === undefined || end <= start) return undefined;
    return { start, end };
  }

  anchor(scalar: number): ReaderContinuousAnchor {
    const index = this.indexForScalar(scalar);
    const fragment = this.items[index];
    const span = fragment === undefined ? 0 : Math.max(0, fragment.endScalar - fragment.startScalar);
    return { index: index, progress: span === 0 ? 0 : Math.max(0, Math.min(1, (scalar - fragment.startScalar) / span)) };
  }

  focus(index: number): void {
    this.firstVisible = index;
    this.lastVisible = index;
  }

  admitVisibleRange(start: number, end: number, startProgress: number): ReaderContinuousVisibleRange | undefined {
    if (this.items.length === 0) return undefined;
    const clampedStart = Math.max(0, Math.min(this.items.length - 1, start));
    const clampedEnd = Math.max(clampedStart, Math.min(this.items.length - 1, end));
    this.firstVisible = clampedStart;
    this.lastVisible = clampedEnd;
    const first = this.items[clampedStart];
    const span = Math.max(0, first.endScalar - first.startScalar);
    // Nearest canonical scalar: flooring both the viewport fraction and the
    // scalar conversion makes repeated restores drift backwards.
    const within = span === 0 ? 0 : Math.min(span - 1, Math.round(span * Math.max(0, Math.min(1, startProgress))));
    return { startIndex: clampedStart, endIndex: clampedEnd, scalar: first.startScalar + within };
  }

  resolveVisibleImages(start: number, end: number, resolve: (startScalar: number) => void): void {
    for (let index = start; index <= end; index += 1) {
      const fragment = this.items[index];
      if (fragment !== undefined && fragment.text.length === 0) resolve(fragment.startScalar);
    }
  }

  private imageId(chapter: ReadingSessionChapter, image: ReadingSessionImage): string {
    return `continuous:${chapter.chapterIndex}:image:${image.startScalar}-${image.endScalar}`;
  }

  private indexForScalar(scalar: number): number {
    if (this.items.length === 0) return 0;
    let lower = 0;
    let upper = this.items.length - 1;
    while (lower < upper) {
      const middle = Math.floor((lower + upper) / 2);
      if (scalar < this.items[middle].endScalar) upper = middle;
      else lower = middle + 1;
    }
    return lower;
  }
}

interface ReaderContinuousViewportParagraph {
  readonly key: string;
}

export interface ReaderContinuousViewportFragment {
  readonly id: string;
  readonly startScalar: number;
  readonly endScalar: number;
  readonly isParagraphStart: boolean;
  readonly continuousSpaceBefore?: boolean;
  readonly nativeParagraph?: ReaderContinuousViewportParagraph;
}

interface ReaderContinuousRowRect {
  readonly y: number;
  readonly height: number;
}

interface ReaderContinuousPosition {
  scalarForY(yVp: number): number;
}

interface ReaderContinuousRowPosition {
  owner: string;
  position: ReaderContinuousPosition;
}

interface ReaderContinuousVisibleItems {
  start: number;
  end: number;
}

export interface ReaderContinuousAnchorTarget<T> {
  fragment: T;
  progress: number;
  scalar: number;
}

export interface ReaderContinuousImageAnchor {
  id: string;
  y: number;
  height: number;
  fraction: number;
  manualScroll: number;
}

export type ReaderContinuousInitialReceipt = 'exact' | 'clamped' | 'fallback';
export type ReaderContinuousAnchorIssue = 'content-unavailable' | 'anchor-invalid' | 'geometry-unavailable' | 'geometry-invalid';

export function readerContinuousListIdentity(chapterIdentity: string, geometryKey: string): string {
  return JSON.stringify([chapterIdentity, geometryKey]);
}

/** Converts List coordinates to canonical document positions. The stage
 * performs native commands and supplies their actual row geometry. */
export class ReaderContinuousViewport<T extends ReaderContinuousViewportFragment> {
  private firstVisible: number = 0;
  private lastVisible: number = 0;
  private readonly paragraphPositions: Map<string, ReaderContinuousRowPosition> = new Map();
  private readonly indexById: Map<string, number> = new Map();
  private imageAnchor: ReaderContinuousImageAnchor | undefined = undefined;
  private initialEpoch: number = 0;
  private awaitingInitialScroll: boolean = true;
  private issuedInitialScroll: boolean = false;
  private initialScrollCancelled: boolean = false;
  private protectSemanticAnchor: boolean = false;
  private targetIndex: number = -1;
  private targetOffset: number = 0;

  get visibleStart(): number { return this.firstVisible; }
  get visibleEnd(): number { return this.lastVisible; }
  get hasImageAnchor(): boolean { return this.imageAnchor !== undefined; }
  get initialGeneration(): number { return this.initialEpoch; }
  get initialPending(): boolean { return this.awaitingInitialScroll; }
  get initialRequested(): boolean { return this.issuedInitialScroll; }
  get allowSemanticReport(): boolean { return !this.awaitingInitialScroll && !this.protectSemanticAnchor; }
  get initialListIndex(): number { return this.targetIndex; }
  get initialOffset(): number { return this.targetOffset; }

  retireInitialReceipt(): void { this.initialEpoch += 1; }

  private beginInitialScroll(): void {
    this.retireInitialReceipt();
    this.awaitingInitialScroll = true;
    this.issuedInitialScroll = false;
    this.initialScrollCancelled = false;
    this.protectSemanticAnchor = false;
    this.targetIndex = -1;
    this.targetOffset = 0;
  }

  cancelInitialForInput(): void {
    if (this.allowSemanticReport) return;
    this.retireInitialReceipt();
    this.initialScrollCancelled = true;
    // DOWN prevents a late receipt. Only actual List movement replaces the semantic anchor.
  }

  admitListMovement(): void {
    this.awaitingInitialScroll = false;
    this.protectSemanticAnchor = false;
  }

  prepareInitialScroll(fragments: T[], anchor: ReaderContinuousAnchor, hasTitle: boolean, spacing: number,
    measureOffset: (target: ReaderContinuousAnchorTarget<T>) => number | undefined): ReaderContinuousAnchorIssue | undefined {
    this.beginInitialScroll();
    const index = Number.isFinite(anchor.index) ? this.clampIndex(fragments.length, Math.trunc(anchor.index)) : 0;
    this.firstVisible = index;
    this.lastVisible = index;
    const fragment = fragments[index];
    if (fragment === undefined) {
      this.abandonInitialScroll();
      return 'content-unavailable';
    }
    const startsWithTitle = hasTitle && index === 0 && fragment.startScalar === 0 && anchor.progress === 0;
    this.targetIndex = startsWithTitle ? 0 : index + (hasTitle ? 1 : 0);
    if (!Number.isFinite(anchor.index) || !Number.isFinite(anchor.progress)) {
      this.protectSemanticAnchor = true;
      return 'anchor-invalid';
    }
    if (startsWithTitle) return undefined;
    const progress = Math.max(0, Math.min(1, anchor.progress));
    const scalar = fragment.startScalar + Math.round((fragment.endScalar - fragment.startScalar) * progress);
    let offset: number | undefined;
    try {
      offset = measureOffset({ fragment, progress, scalar });
    } catch (_) {
      this.protectSemanticAnchor = true;
      return 'geometry-unavailable';
    }
    if (offset === undefined) {
      this.protectSemanticAnchor = true;
      return 'geometry-unavailable';
    }
    const position = offset + this.paragraphSpace(fragment, index, () => spacing);
    if (!Number.isFinite(position) || offset < 0 || position < 0) {
      this.protectSemanticAnchor = true;
      return 'geometry-invalid';
    }
    this.targetOffset = position;
    return undefined;
  }

  abandonInitialScroll(): void {
    this.retireInitialReceipt();
    this.awaitingInitialScroll = false;
    this.protectSemanticAnchor = true;
  }

  canIssueInitialScroll(generation: number): boolean {
    return this.isInitialReceiptCurrent(generation) && !this.issuedInitialScroll;
  }

  markInitialScrollIssued(): void { this.issuedInitialScroll = true; }

  canConfirmInitialScroll(generation: number): boolean {
    return this.isInitialReceiptCurrent(generation) && this.issuedInitialScroll;
  }

  admitInitialGeometry(rect: ReaderContinuousRowRect, contentTop: () => number, atEnd: () => boolean,
    viewportBottom: () => number): ReaderContinuousInitialReceipt | undefined {
    if (rect.height <= 0 || !Number.isFinite(rect.y)) return undefined;
    const targetY = rect.y + this.targetOffset;
    const exact = Math.abs(targetY - contentTop()) <= 1;
    // An EOF clamp can admit a visible requested line. Only real user movement
    // may replace that semantic position with the earlier visual top.
    const clamped = !exact && atEnd() && targetY >= contentTop() &&
      targetY < viewportBottom() && this.targetOffset < rect.height;
    if (!exact && !clamped) return undefined;
    const receipt: ReaderContinuousInitialReceipt = this.protectSemanticAnchor ? 'fallback' :
      (clamped ? 'clamped' : 'exact');
    this.awaitingInitialScroll = false;
    this.protectSemanticAnchor = receipt !== 'exact';
    return receipt;
  }

  updateVisibleItems(rowCount: number, start: number, end: number, titleOffset: number): ReaderContinuousVisibleItems {
    const startFragment = Math.max(0, Math.min(rowCount - 1, start - titleOffset));
    const endFragment = Math.max(startFragment, Math.min(rowCount - 1, end - titleOffset));
    this.firstVisible = startFragment;
    this.lastVisible = endFragment;
    return { start: startFragment, end: endFragment };
  }

  progressForVisibleRow(fragment: T, startFragment: number, rect: ReaderContinuousRowRect,
    contentTop: () => number, spacing: () => number): number | undefined {
    const position = this.paragraphPositions.get(fragment.id)?.position;
    const y = Math.max(0, contentTop() - rect.y - this.paragraphSpace(fragment, startFragment, spacing));
    const span = fragment.endScalar - fragment.startScalar;
    if (fragment.nativeParagraph !== undefined && position === undefined) return undefined;
    return position !== undefined && span > 0 ?
      Math.max(0, Math.min(1, (position.scalarForY(y) - fragment.startScalar) / span)) :
      Math.max(0, Math.min(1, y / rect.height));
  }

  reindex(fragments: T[]): void {
    this.indexById.clear();
    for (let index = 0; index < fragments.length; index += 1) this.indexById.set(fragments[index].id, index);
  }

  retainVisibleRows(previousId: string | undefined, rowCount: number): void {
    const visible = previousId === undefined ? -1 : (this.indexById.get(previousId) ?? -1);
    if (visible < 0) return;
    const span = this.lastVisible - this.firstVisible;
    this.firstVisible = visible;
    this.lastVisible = Math.min(rowCount - 1, visible + span);
  }

  bindParagraphPosition(id: string, owner: string, position: ReaderContinuousPosition): void {
    this.paragraphPositions.set(id, { owner: owner, position: position });
  }

  acceptParagraphPosition(id: string, owner: string, position: ReaderContinuousPosition | undefined,
    fragments: () => T[]): void {
    if (position === undefined) {
      if (this.paragraphPositions.get(id)?.owner === owner) this.paragraphPositions.delete(id);
      return;
    }
    // A recycled row may report after its geometry changed.
    const index = this.indexById.get(id);
    if (index === undefined || fragments()[index]?.nativeParagraph?.key !== owner) return;
    this.bindParagraphPosition(id, owner, position);
  }

  clearParagraphPositions(): void { this.paragraphPositions.clear(); }

  captureImageAnchor(id: string, rect: ReaderContinuousRowRect, contentTop: () => number): ReaderContinuousImageAnchor {
    const anchor: ReaderContinuousImageAnchor = { id: id, y: rect.y, height: rect.height,
      fraction: rect.height > 0 ? Math.max(0, Math.min(1, (contentTop() - rect.y) / rect.height)) : 0, manualScroll: 0 };
    this.imageAnchor = anchor;
    return anchor;
  }

  retireImageAnchor(): void { this.imageAnchor = undefined; }

  accumulateImageScroll(offset: number): void {
    if (this.imageAnchor !== undefined) this.imageAnchor.manualScroll += offset;
  }

  consumeImageAnchor(anchor: ReaderContinuousImageAnchor): number | undefined {
    if (anchor !== this.imageAnchor) return undefined;
    this.retireImageAnchor();
    return this.indexById.get(anchor.id);
  }

  imageAnchorDelta(anchor: ReaderContinuousImageAnchor, rect: ReaderContinuousRowRect): number {
    // Apply layout displacement while preserving scroll and inertia since capture.
    return rect.y - anchor.y + anchor.manualScroll + anchor.fraction * (rect.height - anchor.height);
  }

  private isInitialReceiptCurrent(generation: number): boolean {
    return generation === this.initialEpoch && this.awaitingInitialScroll && !this.initialScrollCancelled &&
      !(this.targetIndex < 0);
  }

  private paragraphSpace(fragment: T, index: number, readSpacing: () => number): number {
    return (fragment.continuousSpaceBefore ?? (index > 0)) && fragment.isParagraphStart ? readSpacing() : 0;
  }

  private clampIndex(count: number, requested: number): number {
    return Math.max(0, Math.min(Math.max(0, count - 1), requested));
  }
}
