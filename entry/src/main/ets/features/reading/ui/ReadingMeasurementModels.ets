import { ReadingSurfaceLayoutMap } from '../application/ReadingSurfaceLayoutMap';

export { MeasuredReadingLine, ParagraphRange } from '../application/ReadingMeasurementFacts';
export { PhysicalReadingPage } from '../presentation/ReadingPhysicalPageModels';

/**
 * A bounded paragraph submitted to the native Text measurement owner.
 * It is discarded after the line metrics have been copied into first-page
 * fragments, keeping real long chapters bounded by the batch limits below.
 */
export class MeasurementParagraph {
  nativeMeasured: boolean = false;
  id: string;
  rangeIndex: number;
  text: string;
  chapterStartScalar: number;
  layoutMap: ReadingSurfaceLayoutMap;
  controller: TextController;
  isParagraphStart: boolean;
  /** Absolute resume target; shaping always receives the complete paragraph. */
  requestedStartScalar: number;

  constructor(
    id: string,
    rangeIndex: number,
    text: string,
    chapterStartScalar: number,
    layoutMap: ReadingSurfaceLayoutMap,
    controller: TextController,
    isParagraphStart: boolean,
    requestedStartScalar: number,
  ) {
    this.id = id;
    this.rangeIndex = rangeIndex;
    this.text = text;
    this.chapterStartScalar = chapterStartScalar;
    this.layoutMap = layoutMap;
    this.controller = controller;
    this.isParagraphStart = isParagraphStart;
    this.requestedStartScalar = requestedStartScalar;
  }
}
