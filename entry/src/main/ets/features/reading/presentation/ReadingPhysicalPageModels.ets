import type { image } from '@kit.ImageKit';
import type { ReaderAppearanceSnapshot } from '../application/ReaderAppearanceState';
import type {
  ReadingPaginationKey,
  ReadingPaginationPrefixObservation,
} from '../application/ReadingPaginationIndex';
import type { MeasuredReadingLine, ParagraphRange } from '../application/ReadingMeasurementFacts';

export type { MeasuredReadingLine, ParagraphRange };

export interface ReaderNativeTextStyle {
  widthVp: number;
  fontFamily: string;
  fontSize: number;
  fontWeight: number | FontWeight | string;
  lineHeight: number;
  letterSpacing: number;
  color: ResourceColor;
  alignment: TextAlign;
  breakAll: boolean;
  bookBody?: boolean;
  punctuationOverflow?: boolean;
  rightPaintOutsetVp?: number;
  indentVp?: number;
  direction?: Direction;
  extraLineSpacingVp?: number;
}

/** Plain reconstruction facts may cross a retained presentation boundary.
 * Platform nodes and UIContext never enter observed page state. */
export interface ReaderNativeParagraphRecipe {
  key: string;
  text: string;
  startScalar: number;
  firstLine: number;
  lastLine: number;
  wholeParagraph?: boolean;
  style: ReaderNativeTextStyle;
}

export class ReadingSurfacePageFragment {
  id: string;
  text: string;
  isParagraphStart: boolean;
  startScalar: number;
  endScalar: number;
  imageSource: image.PixelMap | undefined;
  fileUri: string | undefined;
  imageHeight: number;
  imageWidthBasisPoints: number;
  layoutHeight: number;
  nativeParagraph: ReaderNativeParagraphRecipe | undefined;
  nativeTitle: ReaderNativeParagraphRecipe | undefined;
  nativeParagraphFirst: boolean = false;
  continuousSpaceBefore: boolean | undefined = undefined;
  unavailable: 'chapter' | 'image' | undefined = undefined;

  constructor(
    id: string,
    text: string,
    isParagraphStart: boolean,
    startScalar: number = 0,
    endScalar?: number,
    imageSource?: image.PixelMap,
    imageHeight: number = 0,
    fileUri?: string,
    layoutHeight: number = imageHeight,
    imageWidthBasisPoints: number = 10000,
  ) {
    this.id = id;
    this.text = text;
    this.isParagraphStart = isParagraphStart;
    this.startScalar = startScalar;
    this.endScalar = endScalar ?? startScalar + text.length;
    this.imageSource = imageSource;
    this.imageHeight = imageHeight;
    this.imageWidthBasisPoints = imageWidthBasisPoints;
    this.fileUri = fileUri;
    this.layoutHeight = layoutHeight;
  }
}

export class PhysicalReadingPage {
  fragments: ReadingSurfacePageFragment[];
  startScalar: number;
  endScalar: number;
  contentHeight: number;
  bodyCapacity: number;
  measuredAppearance: ReaderAppearanceSnapshot | undefined;
  // Written once by the accepted measurement, before publication. Keep the
  // original request even after a complete chapter index replaces its draft.
  paginationKey: ReadingPaginationKey | undefined = undefined;
  paginationObservation: ReadingPaginationPrefixObservation | undefined = undefined;

  constructor(
    fragments: ReadingSurfacePageFragment[],
    startScalar: number,
    endScalar: number,
    contentHeight: number,
    bodyCapacity: number,
    measuredAppearance?: ReaderAppearanceSnapshot,
  ) {
    this.fragments = fragments;
    this.startScalar = startScalar;
    this.endScalar = endScalar;
    this.contentHeight = contentHeight;
    this.bodyCapacity = bodyCapacity;
    this.measuredAppearance = measuredAppearance;
  }
}
