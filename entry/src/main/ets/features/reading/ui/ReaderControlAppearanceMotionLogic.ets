import { ReaderAppearancePixelProbe } from '../../../app/diagnostics/ReaderAppearancePixelProbe';
import { readerFontFamilyReady, prepareReaderFontFamily } from '../../../ui/foundation/ReaderFonts';
import { readerAppColor } from '../../../ui/foundation/ReaderThemeRegistry';
import {
  appearanceSelectMenuPosition, type AppearanceSelectMenuPosition,
} from '../../../ui/controls/ReaderSelectAppearanceStyle';
import {
  readerControlMotionClipPath, readerControlMotionClipRects, type ReaderControlMotionClipRect,
} from './ReaderControlMotionGeometry';
import {
  readReaderControlNativeActor, type MotionActor, ReaderControlFontVerificationTrack,
  ReaderControlVerificationFontTrace,
} from './ReaderControlVerificationMotion';
import type { ReaderControlVerificationSession } from './ReaderControlVerificationSession';
import {
  moveReaderAppearanceFontSlot, type ReaderAppearanceFontSlot, type ReaderAppearanceSnapshot,
  type ReaderAppearanceIndent, type ReaderAppearanceMetric, type ReaderAppearanceStepDirection,
  normalizeReaderAppearanceFontOrder,
} from '../application/ReaderAppearanceState';
import { readerAppearanceFontSlotFamily, readerAppearanceFontSlotLabel } from './ReaderAppearanceRenderStyle';
import type { ReaderChineseConversionMode } from '../../../common/reading/ReaderChineseConversionTypes';
import {
  readerControlAppearanceMinimumFacts, type ReaderControlAppearanceFontMinimumInput,
  type ReaderControlAppearanceMinimumInput, readerControlAppearanceMetricLabel,
  readerControlAppearanceMetricValue, readerControlAppearanceSelectValue,
} from './ReaderControlAppearanceMinimum';
import {
  readerControlAppearanceFontActor, readerControlAppearanceFontDropIndex, readerControlIslandFontGrid,
  sampleReaderControlAppearance, type ReaderControlAppearanceFrame,
  type ReaderControlAppearanceImportLayout, type ReaderControlAppearanceMinimumProfile,
  readerControlIslandFontAutoScrollDelta, type ReaderControlAppearanceActor,
} from './ReaderControlAppearanceGeometry';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import { FrameCallback } from '@kit.ArkUI';
import { READER_LAYOUT_DEBUG_BUILD } from '../../../ui/foundation/ReaderLayoutInvariantSignals';
import type { ReaderControlFontOrderPresentation } from './ReaderControlPresentationCoordinator';
import { hilog } from '@kit.PerformanceAnalysisKit';
import curves from '@ohos.curves';
import { MotionPointTrack } from '../../../ui/foundation/MotionPointTrack';
import { readerMotionNowMs } from '../../../ui/foundation/ReaderMotionClock';
import { readerTransitionFrameSamplingEnabled } from '../../../ui/foundation/ReaderTransitionSignals';
import { motionSpecGet } from '../../../ui/foundation/MotionSpec';

export function computeAppearanceRestoreScrollTarget(
  offset: number,
  motionProgress: number,
  availableWidth: number,
  availableHeight: number,
  fullContentHeight: number,
  themeCount: number,
  previousFonts: ReaderAppearanceFontSlot[],
  fonts: ReaderAppearanceFontSlot[],
  previous: ReaderControlAppearanceMinimumProfile,
  next: ReaderControlAppearanceMinimumProfile,
  fullInput: boolean,
  importLayout: ReaderControlAppearanceImportLayout,
): number {
  const oldFrame = sampleReaderControlAppearance(
    motionProgress, availableWidth, fullContentHeight, themeCount, previousFonts.length - 1, previous,
  );
  const newFrame = sampleReaderControlAppearance(
    motionProgress, availableWidth, fullContentHeight, themeCount, fonts.length - 1, next,
  );
  const pairs: ReaderAppearanceScrollPair[] = [];
  for (let index = 0; index < themeCount; index += 1) {
    pairs.push({
      before: (fullInput ? oldFrame.themeShells[index] : oldFrame.themeSwatches[index]).y,
      after: (fullInput ? newFrame.themeShells[index] : newFrame.themeSwatches[index]).y,
    });
  }
  const oldQuick = previousFonts.filter((font: ReaderAppearanceFontSlot): boolean => font !== 'import');
  const newQuick = fonts.filter((font: ReaderAppearanceFontSlot): boolean => font !== 'import');
  previousFonts.forEach((font: ReaderAppearanceFontSlot, index: number): void => {
    const target = fonts.indexOf(font);
    if (target < 0 || (font === 'import' && !fullInput)) return;
    pairs.push({
      before: readerControlAppearanceFontActor(
        oldFrame, oldQuick.indexOf(font), index, font === 'import', importLayout,
      ).y,
      after: readerControlAppearanceFontActor(
        newFrame, newQuick.indexOf(font), target, font === 'import', importLayout,
      ).y,
    });
  });
  if (fullInput) {
    for (let index = 0; index < 6; index += 1) {
      pairs.push({
        before: oldFrame.layout.y + 21 + previous.layoutHeaderHeight +
          Math.min(index, 2) * previous.selectRowHeight + Math.max(0, index - 2) * previous.stepperRowHeight,
        after: newFrame.layout.y + 21 + next.layoutHeaderHeight +
          Math.min(index, 2) * next.selectRowHeight + Math.max(0, index - 2) * next.stepperRowHeight,
      });
    }
  }
  let anchor: ReaderAppearanceScrollPair = { before: 0, after: 0 };
  for (const pair of pairs) {
    if (pair.before <= offset && pair.before >= anchor.before) anchor = pair;
  }
  const height = fullInput ? newFrame.contentHeight : newFrame.quickContentHeight;
  return Math.max(0, Math.min(Math.max(0, height - availableHeight), offset + anchor.after - anchor.before));
}

export function computeAppearanceIslandFontDropIndex(
  availableWidth: number,
  moreSheetMode: boolean,
  fontOrigin: ReaderControlAppearancePoint,
  fontCount: number,
  x: number,
  y: number,
): number {
  const inset = moreSheetMode ? 60 : 16;
  const grid = readerControlIslandFontGrid(Math.max(0, availableWidth - inset - TOK_BORDER_W * 2));
  const column = Math.min(grid.columns - 1, Math.max(0,
    Math.floor((fontOrigin.x + grid.columnStride / 2 + x) / grid.columnStride)));
  const row = Math.min(Math.ceil(fontCount / grid.columns) - 1, Math.max(0,
    Math.floor((fontOrigin.y + grid.rowStride / 2 + y) / grid.rowStride)));
  return Math.max(0, Math.min(fontCount - 1, row * grid.columns + column));
}

export function computeAppearanceNextFontOrder(
  fixedIsland: boolean,
  availableWidth: number,
  moreSheetMode: boolean,
  frame: ReaderControlAppearanceFrame,
  fontOrigin: ReaderControlAppearancePoint,
  fontOriginalOrder: ReaderAppearanceFontSlot[],
  fontOriginalIndex: number,
  draggedFontId: string,
  importLayout: ReaderControlAppearanceImportLayout,
  x: number,
  y: number,
): ReaderAppearanceFontSlot[] {
  const target = fixedIsland ?
    computeAppearanceIslandFontDropIndex(availableWidth, moreSheetMode, fontOrigin, fontOriginalOrder.length, x, y) :
    readerControlAppearanceFontDropIndex(frame, fontOrigin.x, fontOrigin.y, x, y, fontOriginalOrder.length);
  if (importLayout === 'source-overlap-pending') {
    const visible = fontOriginalOrder.filter((slot: ReaderAppearanceFontSlot): boolean => slot !== 'import');
    const from = visible.indexOf(draggedFontId as ReaderAppearanceFontSlot);
    const ordered = moveReaderAppearanceFontSlot(visible, from, Math.min(7, target))
      .filter((slot: ReaderAppearanceFontSlot): boolean => slot !== 'import');
    const result: ReaderAppearanceFontSlot[] = [];
    let visibleIndex = 0;
    fontOriginalOrder.forEach((slot: ReaderAppearanceFontSlot): void => {
      if (slot === 'import') result.push(slot);
      else {
        result.push(ordered[visibleIndex]);
        visibleIndex += 1;
      }
    });
    return result;
  }
  return moveReaderAppearanceFontSlot(fontOriginalOrder, fontOriginalIndex, target);
}

export function runAppearanceSelectMotionTrace(
  context: UIContext,
  verification: ReaderControlVerificationSession | undefined,
  opening: boolean,
  kind: string,
  generation: number,
  reduceMotion: boolean,
  selectFocusId: string,
  inputRevision: number,
  isFrameValid: () => boolean,
  isPixelFrameValid: () => boolean,
): void {
  if (verification?.observing() !== true) return;
  const frames: ReaderControlSelectNativeFrame[] = [];
  const pixelArmed = kind === 'indent' && !reduceMotion && ReaderAppearancePixelProbe.armed();
  const readingId = pixelArmed ? verification.observationIdentity() : '';
  const pixel = pixelArmed ?
    ReaderAppearancePixelProbe.begin(
      context.getWindowId(), readingId, selectFocusId, generation, opening,
      (): boolean => verification.observing() && isPixelFrameValid() && readingId === verification.observationIdentity(),
    ) : undefined;
  const collect = (timeNs: number): void => {
    if (verification.observing() !== true || !isFrameValid()) return;
    const actor = readReaderControlNativeActor(context, 'reader-control-appearance-overlay');
    if (pixel !== undefined) {
      const rect = actor.layoutRectVp;
      if (!actor.mounted) pixel(timeNs);
      else if (actor.uniqueId !== undefined && actor.clipToFrame === true && actor.visible === true &&
        rect !== undefined && rect.width >= 24 && rect.height > 0) {
        const x = Math.floor(context.vp2px(rect.x + rect.width - 14));
        const y = Math.floor(context.vp2px(rect.y - 4));
        pixel(timeNs, {
          id: actor.uniqueId,
          x: x,
          y: y,
          width: Math.ceil(context.vp2px(8)),
          height: Math.ceil(context.vp2px(rect.y + rect.height + 4)) - y,
        });
      }
    }
    const frame: ReaderControlSelectNativeFrame = { timeNs: timeNs, actor: actor };
    frames.push(frame);
    if (frames.length < 25) {
      context.postFrameCallback(new ReaderFontMotionFrameCallback(collect));
    } else {
      const trace: ReaderControlSelectNativeTrace = {
        opening: opening,
        kind: kind,
        generation: generation,
        frames: frames,
      };
      verification.effect('appearance-selector', 'trace', trace, 'motion');
    }
  };
  context.postFrameCallback(new ReaderFontMotionFrameCallback(collect));
  void inputRevision;
}

export function buildAppearanceClipRects(
  motionProgress: number,
  extended: boolean,
  a: ReaderControlMotionClipRect,
  b: ReaderControlMotionClipRect,
  c: ReaderControlMotionClipRect,
  fullContentHeight: number,
  fullScrollOffset: number,
  extendedOffset: number,
  extendedFullOffset: number,
  extendedQuickOffset: number,
  isImportFont: boolean,
  pxPerVp: number,
): string {
  if (extended) {
    return readerControlMotionClipPath(readerControlMotionClipRects(
      motionProgress,
      { x: a.x, y: a.y - extendedFullOffset, width: a.width, height: a.height },
      { x: b.x, y: b.y - extendedOffset, width: b.width, height: b.height },
      { x: c.x, y: c.y - extendedQuickOffset, width: c.width, height: c.height },
      fullContentHeight,
      0,
    ), pxPerVp);
  }
  const rects: ReaderControlMotionClipRect[] = isImportFont ?
    [{ x: 0, y: 0, width: b.width, height: b.height }] :
    readerControlMotionClipRects(motionProgress, a, b, c, fullContentHeight, fullScrollOffset);
  return readerControlMotionClipPath(rects, pxPerVp);
}

export function appearanceDividerColor(scheme: string): string {
  return readerAppColor('TOK_LINE', scheme);
}

export function buildAppearanceMinimumInput(
  snapshot: ReaderAppearanceSnapshot,
  order: ReaderAppearanceFontSlot[],
  readyPreviewFamilies: string[],
  chineseConversionMode: ReaderChineseConversionMode,
): ReaderControlAppearanceMinimumInput {
  const fonts: ReaderControlAppearanceFontMinimumInput[] = order.map(
    (font: ReaderAppearanceFontSlot): ReaderControlAppearanceFontMinimumInput => {
      const saved = readerAppearanceFontSlotFamily(snapshot, font);
      const family = saved === 'ReaderNotoSansSC' ? 'ReaderNotoSansSCUIRegular' : saved;
      return {
        label: readerAppearanceFontSlotLabel(snapshot, font),
        family: readyPreviewFamilies.includes(family) || readerFontFamilyReady(family) ? family : 'HarmonyOS Sans',
      };
    },
  );
  return readerControlAppearanceMinimumFacts({
    snapshot: snapshot,
    chineseConversionMode: chineseConversionMode,
    fonts: fonts,
    fontOrder: order,
  });
}

export function computeAppearanceSelectAnchor(
  kind: string,
  minimum: ReaderControlAppearanceMinimumProfile | undefined,
  frame: ReaderControlAppearanceFrame,
  rowTop: number,
  selectRowHeight: number,
  availableWidth: number,
  availableHeight: number,
  nativeOffset: number | undefined,
  extended: boolean,
  extendedScrollOffset: number,
  nativeScrollOffset: number,
): AppearanceSelectMenuPosition {
  if (minimum === undefined) {
    return appearanceSelectMenuPosition(
      frame.layout.x + frame.sectionWidth - 12,
      frame.layout.y + rowTop + 5.5 - nativeScrollOffset,
      readerAppearanceSelectOptions(kind).length,
      availableWidth,
      availableHeight,
    );
  }
  const triggerHeight = minimum.selectTriggerHeight ?? 30;
  const triggerWidth = kind === 'language' ? minimum.languageTriggerWidth : minimum.indentTriggerWidth;
  const right = minimum.selectStacked && triggerWidth !== undefined ?
    frame.layout.x + 16 + (frame.sectionWidth - 28 + triggerWidth) / 2 :
    frame.layout.x + frame.sectionWidth - 12;
  const scroll = nativeOffset !== undefined && Number.isFinite(nativeOffset) ? nativeOffset :
    extended ? extendedScrollOffset : nativeScrollOffset;
  const triggerTop = minimum.selectStacked ? selectRowHeight - triggerHeight - 7 :
    (selectRowHeight - triggerHeight - 1) / 2;
  const natural = kind === 'language' ? minimum.languageMenuHeight : minimum.indentMenuHeight;
  const menuHeight = natural === undefined ? undefined : Math.min(natural, availableHeight);
  return appearanceSelectMenuPosition(
    right,
    frame.layout.y + rowTop + triggerTop - scroll,
    readerAppearanceSelectOptions(kind).length,
    availableWidth,
    availableHeight,
    triggerHeight,
    menuHeight,
  );
}

export interface ReaderControlAppearancePoint {
  x: number;
  y: number;
}

export interface ReaderControlAppearanceLayoutMetrics {
  layoutHeaderHeight: number;
  selectRowHeight: number;
  stepperRowHeight: number;
  stepperOffset: number;
  stepperLabelTop: number;
  stepperValueTop: number;
  stepperBgTop: number;
  stepperPlusX: number;
  stepperValueX: number;
  stepperMinusX: number;
  indentRowTop: number;
  languageRowTop: number;
}

export interface ReaderControlSelectNativeFrame {
  timeNs: number;
  actor: MotionActor;
}

export interface ReaderControlSelectNativeTrace {
  opening: boolean;
  kind: string;
  generation: number;
  frames: ReaderControlSelectNativeFrame[];
}

export interface ReaderControlFontDragStart {
  font: ReaderAppearanceFontSlot;
  order: ReaderAppearanceFontSlot[];
  generation: number;
}

export interface ReaderControlFontDragRelease {
  commit: boolean;
  changed: boolean;
  order: ReaderAppearanceFontSlot[];
}

export interface ReaderControlPendingFontOrder {
  presentation: ReaderControlFontOrderPresentation;
  order: string;
  admitted: boolean;
}

export interface ReaderAppearanceScrollPair {
  before: number;
  after: number;
}

export class ReaderAppearanceTextMaximum implements AttributeModifier<TextAttribute> {
  private readonly maximum: number | undefined;
  constructor(maximum: number | undefined) {
    this.maximum = maximum;
  }
  applyNormalAttribute(instance: TextAttribute): void {
    if (this.maximum !== undefined) {
      instance.constraintSize({ maxWidth: this.maximum });
    }
  }
}

let nextReaderAppearanceSelectFocusIdentity: number = 0;

export function nextReaderAppearanceSelectFocusId(): string {
  return `reader-appearance-select:${++nextReaderAppearanceSelectFocusIdentity}`;
}

export class ReaderFontMotionFrameCallback extends FrameCallback {
  private readonly callback: (timeNs: number) => void;
  constructor(callback: (timeNs: number) => void) {
    super();
    this.callback = callback;
  }
  onFrame(timeNs: number): void {
    this.callback(timeNs);
  }
  onIdle(_remaining: number): void {}
}

export function readerAppearanceSelectLabel(kind: string): string {
  return kind === 'indent' ? '缩进' : (kind === 'language' ? '简繁' : '');
}

export function readerAppearanceSelectOptions(kind: string): string[] {
  if (kind === 'indent') return ['无', '1字符', '2字符'];
  if (kind === 'language') return ['原文', '繁转简', '简转繁'];
  return [];
}

export function readerAppearanceSelectDisplayValue(
  displayedFacts: ReaderControlAppearanceMinimumInput | undefined,
  snapshot: ReaderAppearanceSnapshot,
  chineseConversionMode: ReaderChineseConversionMode,
  kind: string,
): string {
  if (kind === 'indent') {
    return displayedFacts?.indentValue ??
      readerControlAppearanceSelectValue(snapshot, chineseConversionMode, kind);
  }
  return displayedFacts?.languageValue ??
    readerControlAppearanceSelectValue(snapshot, chineseConversionMode, kind);
}

export function readerAppearanceMetricLabelText(metric: ReaderAppearanceMetric): string {
  return metric === 'pageMarginOffset' ? '页边距' : readerControlAppearanceMetricLabel(metric);
}

export function readerAppearanceMetricValueText(
  snapshot: ReaderAppearanceSnapshot,
  metric: ReaderAppearanceMetric,
): string {
  if (metric === 'pageMarginOffset') {
    const offset = snapshot.pageMarginOffset ?? 0;
    return offset === 0 ? '默认' : `${offset > 0 ? '+' : ''}${offset}`;
  }
  return readerControlAppearanceMetricValue(snapshot, metric);
}

export function readerAppearanceMetricStepNativeId(
  metric: ReaderAppearanceMetric,
  direction: ReaderAppearanceStepDirection,
): string {
  return `reader-control-appearance-metric-step-${metric}-${direction < 0 ? 'minus' : 'plus'}`;
}

export function readerAppearanceMetricValueNativeId(metric: ReaderAppearanceMetric): string | undefined {
  return READER_LAYOUT_DEBUG_BUILD ? `reader-control-appearance-metric-value-${metric}` : undefined;
}

export function applyReaderAppearanceSelect(
  kind: string,
  value: string,
  currentIndent: ReaderAppearanceIndent,
  conversionIdentity: string,
  onIndentRequest: (indent: ReaderAppearanceIndent) => void,
  onChineseConversionChange: (mode: ReaderChineseConversionMode, identity?: string) => void,
): void {
  if (kind === 'indent') {
    const indent: ReaderAppearanceIndent = value === '无' ? 'none' : (value === '1字符' ? 'single' : 'firstLine');
    if (indent !== currentIndent) onIndentRequest(indent);
  } else if (kind === 'language') {
    const mode: ReaderChineseConversionMode = value === '繁转简' ? 't2s' : (value === '简转繁' ? 's2t' : 'none');
    onChineseConversionChange(mode, conversionIdentity);
  }
}

function stepperControlTop(minimum: ReaderControlAppearanceMinimumProfile | undefined, stepperRowHeight: number,
  stepperOffset: number, base: number): number {
  const height = base === 12 ? minimum?.stepperLabelHeight ?? 18 : base === 8 ? minimum?.stepperValueHeight ?? 25 :
    Math.max(27, (minimum?.stepperValueHeight ?? 25) + 2, (minimum?.stepButtonTextHeight ?? 25) + 2);
  return stepperOffset + (stepperRowHeight - stepperOffset - height) / 2 - (base === 12 ? 0 : .5);
}

export function computeAppearanceLayoutMetrics(
  sectionWidth: number,
  minimum: ReaderControlAppearanceMinimumProfile | undefined,
): ReaderControlAppearanceLayoutMetrics {
  const layoutHeaderHeight = minimum?.layoutHeaderHeight ?? 17;
  const selectRowHeight = minimum?.selectRowHeight ?? 42;
  const stepperRowHeight = minimum?.stepperRowHeight ?? 42;
  const stepperOffset = minimum?.stepperStacked ? minimum.stepperLabelHeight + 6 : 0;
  const stepperPlusX = sectionWidth - 7 - (minimum?.stepButtonWidth ?? 44);
  const stepperValueX = stepperPlusX + ((minimum?.stepButtonWidth ?? 44) - (minimum?.stepButtonTextWidth ?? 26)) / 2 -
    (minimum?.stepperValueWidth ?? 44);
  const stepperMinusX = stepperValueX + ((minimum?.stepButtonWidth ?? 44) - (minimum?.stepButtonTextWidth ?? 26)) / 2 -
    (minimum?.stepButtonWidth ?? 44);
  return {
    layoutHeaderHeight: layoutHeaderHeight,
    selectRowHeight: selectRowHeight,
    stepperRowHeight: stepperRowHeight,
    stepperOffset: stepperOffset,
    stepperLabelTop: stepperControlTop(minimum, stepperRowHeight, stepperOffset, 12),
    stepperValueTop: stepperControlTop(minimum, stepperRowHeight, stepperOffset, 8),
    stepperBgTop: stepperControlTop(minimum, stepperRowHeight, stepperOffset, 7),
    stepperPlusX: stepperPlusX,
    stepperValueX: stepperValueX,
    stepperMinusX: stepperMinusX,
    indentRowTop: 10 + layoutHeaderHeight + 11,
    languageRowTop: 10 + layoutHeaderHeight + 11 + selectRowHeight,
  };
}

export interface AppearanceFontHostCallbacks {
  getUIContext: () => UIContext;
  isFeedbackMounted: () => boolean;
  isFixedIsland: () => boolean;
  isMoreSheetMode: () => boolean;
  isReduceMotion: () => boolean;
  isFullInput: () => boolean;
  isFontInput: (font: ReaderAppearanceFontSlot) => boolean;
  getAvailableWidth: () => number;
  getImportLayout: () => ReaderControlAppearanceImportLayout;
  getDisplaySnapshot: () => ReaderAppearanceSnapshot;
  getFrame: () => ReaderControlAppearanceFrame;
  getIslandScroller: () => Scroller;
  getActorPosition: (actor: ReaderControlAppearanceActor, shared: boolean) => ReaderControlAppearancePoint;
  getDraggedFontId: () => string;
  setDraggedFontId: (id: string) => void;
  getDraggedOffsetX: () => number;
  setDraggedOffsetX: (x: number) => void;
  getDraggedOffsetY: () => number;
  setDraggedOffsetY: (y: number) => void;
  getPreviewFontOrder: () => ReaderAppearanceFontSlot[];
  setPreviewFontOrder: (order: ReaderAppearanceFontSlot[]) => void;
  getNativeSettlingOrder: () => ReaderAppearanceFontSlot[];
  setNativeSettlingOrder: (order: ReaderAppearanceFontSlot[]) => void;
  getFontMotionTimeMs: () => number;
  setFontMotionTimeMs: (ms: number) => void;
  getReadyPreviewFamilies: () => string[];
  setReadyPreviewFamilies: (families: string[]) => void;
  getFontIds: () => ReaderAppearanceFontSlot[];
  getVerificationSession: () => ReaderControlVerificationSession | undefined;
  onFontOrderChange: (order: ReaderAppearanceFontSlot[]) => ReaderControlFontOrderPresentation;
  onFontReorderActivityChange: (active: boolean) => void;
  onSnapshotChanged: () => void;
  onPublishMinimumMeasurer: () => void;
}

export class ReaderControlAppearanceFontController {
  private readonly host: AppearanceFontHostCallbacks;
  private readonly previewQueue: string[] = [];
  private readonly requestedPreviewFamilies: Set<string> = new Set();
  private previewLoadActive: boolean = false;
  previewLifecycle: number = 0;

  private islandScrollTop: number = 0;
  private islandScrollHeight: number = 0;
  private islandFontScrollStart: number = 0;
  private islandFontDragX: number = 0;
  private islandFontDragY: number = 0;
  private islandFontScrollRunning: boolean = false;
  private islandFontScrollGeneration: number = 0;

  fontPointerId: number = -1;
  private fontDownX: number = 0;
  private fontDownY: number = 0;
  private fontOriginalIndex: number = -1;
  private fontOriginalOrder: ReaderAppearanceFontSlot[] = [];
  private fontOrigin: ReaderControlAppearancePoint = { x: 0, y: 0 };
  suppressFontClick: boolean = false;
  private readonly fontVerification: ReaderControlVerificationFontTrace = new ReaderControlVerificationFontTrace();
  private fontMotionGeneration: number = 0;
  pendingFontOrder: ReaderControlPendingFontOrder | undefined = undefined;
  readonly fontTracks: Map<string, MotionPointTrack> = new Map();
  private readonly fontMotionCurve = curves.cubicBezierCurve(0, 0, .58, 1);

  constructor(host: AppearanceFontHostCallbacks) {
    this.host = host;
  }

  dispose(): void {
    this.previewLifecycle += 1;
    this.previewQueue.length = 0;
    this.requestedPreviewFamilies.clear();
    this.cancelDrag();
  }

  requestVisiblePreview(font: ReaderAppearanceFontSlot): void {
    if (font === 'custom' || font === 'import') return;
    const saved = readerAppearanceFontSlotFamily(this.host.getDisplaySnapshot(), font);
    const family = saved === 'ReaderNotoSansSC' ? 'ReaderNotoSansSCUIRegular' : saved;
    if (readerFontFamilyReady(family) || this.requestedPreviewFamilies.has(family)) return;
    this.requestedPreviewFamilies.add(family);
    this.previewQueue.push(family);
    this.loadNextPreview();
  }

  private loadNextPreview(): void {
    if (this.previewLoadActive || this.previewQueue.length === 0) return;
    const family = this.previewQueue.shift()!;
    const lifecycle = this.previewLifecycle;
    this.previewLoadActive = true;
    void prepareReaderFontFamily(family).then((): void => {
      const current = this.host.getReadyPreviewFamilies();
      if (lifecycle === this.previewLifecycle && !current.includes(family)) {
        this.host.setReadyPreviewFamilies([...current, family]);
        this.host.onPublishMinimumMeasurer();
      }
    }).catch((error: Error): void => {
      hilog.warn(0x5244, 'Reader', 'Font preview preparation failed: %{private}s', error.message);
    }).finally((): void => {
      this.previewLoadActive = false;
      this.requestedPreviewFamilies.delete(family);
      this.loadNextPreview();
    });
  }

  beginDrag(font: ReaderAppearanceFontSlot): void {
    if (!this.host.isFullInput() || !this.host.isFontInput(font) ||
      this.fontPointerId < 0 || this.host.getDraggedFontId() !== '') return;
    const visible = this.cellPosition(font);
    this.fontOriginalOrder = normalizeReaderAppearanceFontOrder(this.host.getDisplaySnapshot().fontOrder);
    this.host.setPreviewFontOrder(this.fontOriginalOrder.slice());
    this.fontOriginalIndex = this.fontOriginalOrder.indexOf(font);
    this.fontOrigin = visible;
    this.host.setDraggedFontId(font);
    this.host.setDraggedOffsetX(0);
    this.host.setDraggedOffsetY(0);
    if (this.host.isFixedIsland()) {
      this.islandFontScrollStart = this.host.getIslandScroller().currentOffset()?.yOffset ?? 0;
      this.islandFontDragX = 0;
      this.islandFontDragY = this.fontDownY;
    }
    this.suppressFontClick = true;
    this.host.onFontReorderActivityChange(true);
    const facts: ReaderControlFontDragStart = {
      font: font, order: this.fontOriginalOrder.slice(), generation: this.fontMotionGeneration,
    };
    this.host.getVerificationSession()?.effect('font-reorder', 'drag-started', facts);
  }

  handleTouch(font: ReaderAppearanceFontSlot, event: TouchEvent): void {
    if (!this.host.isFullInput() || !this.host.isFontInput(font)) return;
    if (event.type === TouchType.Cancel) {
      this.settleDrag(false);
      return;
    }
    const touches = event.type === TouchType.Up ? event.changedTouches : event.touches;
    if (event.type === TouchType.Down) {
      if (this.fontPointerId >= 0) return;
      const pointer = event.changedTouches.length > 0 ? event.changedTouches[0] : touches[0];
      if (pointer === undefined) return;
      this.retireOrderPresentation();
      this.suppressFontClick = false;
      this.fontPointerId = pointer.id;
      this.fontDownX = pointer.windowX;
      this.fontDownY = pointer.windowY;
      const track = this.fontTracks.get(font);
      if (track !== undefined) {
        const visible = this.cellPosition(font);
        this.fontTracks.set(font, new MotionPointTrack(visible, visible, readerMotionNowMs(), 0));
      }
      return;
    }
    for (let index = 0; index < touches.length; index += 1) {
      const pointer = touches[index];
      if (pointer.id !== this.fontPointerId) continue;
      if (this.host.getDraggedFontId() === font) {
        event.stopPropagation();
        if (this.host.isFixedIsland()) {
          this.islandFontDragX = pointer.windowX - this.fontDownX;
          this.islandFontDragY = pointer.windowY;
          this.syncIslandDrag();
        } else {
          this.updateDrag(pointer.windowX - this.fontDownX, pointer.windowY - this.fontDownY);
        }
        if (event.type === TouchType.Up) {
          this.settleDrag(true);
          return;
        }
        if (this.host.isFixedIsland()) this.updateIslandAutoScroll();
      }
      if (event.type === TouchType.Up) {
        this.fontPointerId = -1;
        if (this.host.getDraggedFontId() === '') {
          this.animatePositions(this.capturePositions(), motionSpecGet('reader.font.reorder.settle')!.durationMs);
        }
      }
      return;
    }
  }

  private syncIslandDrag(): void {
    if (this.host.getDraggedFontId() === '') return;
    const scroll = this.host.getIslandScroller().currentOffset()?.yOffset ?? this.islandFontScrollStart;
    this.updateDrag(this.islandFontDragX, this.islandFontDragY - this.fontDownY + scroll - this.islandFontScrollStart);
  }

  private islandAutoScrollDelta(): number {
    if (this.host.getDraggedFontId() === '') return 0;
    return readerControlIslandFontAutoScrollDelta(
      this.islandFontDragY - this.islandScrollTop,
      this.islandScrollHeight,
      this.islandFontDragY - this.fontDownY,
    );
  }

  private usesNativeReorder(): boolean {
    return this.host.getVerificationSession()?.observing() !== true &&
      !readerTransitionFrameSamplingEnabled() && !this.host.isReduceMotion() && this.host.isFullInput();
  }

  private updateIslandAutoScroll(): void {
    if (this.islandFontScrollRunning || this.islandAutoScrollDelta() === 0) return;
    this.islandFontScrollRunning = true;
    const generation = ++this.islandFontScrollGeneration;
    this.scheduleIslandAutoScrollFrame(generation);
  }

  private scheduleIslandAutoScrollFrame(generation: number): void {
    try {
      this.host.getUIContext().postFrameCallback(new ReaderFontMotionFrameCallback((): void => {
        if (!this.host.isFeedbackMounted() || generation !== this.islandFontScrollGeneration ||
          !this.islandFontScrollRunning) return;
        const delta = this.islandAutoScrollDelta();
        const scroller = this.host.getIslandScroller();
        const offset = scroller.currentOffset()?.yOffset ?? 0;
        if (delta === 0 || (delta < 0 && offset <= 0) || (delta > 0 && scroller.isAtEnd())) {
          this.stopIslandAutoScroll();
        } else {
          scroller.scrollBy(0, delta);
          this.scheduleIslandAutoScrollFrame(generation);
        }
      }));
    } catch (_) {
      this.stopIslandAutoScroll();
    }
  }

  private stopIslandAutoScroll(): void {
    this.islandFontScrollGeneration += 1;
    this.islandFontScrollRunning = false;
  }

  private updateDrag(x: number, y: number): void {
    if (this.fontOriginalIndex < 0) return;
    const useNative = this.usesNativeReorder();
    const positions = useNative ? undefined : this.capturePositions();
    const previous = this.host.getPreviewFontOrder().join('|');
    this.host.setDraggedOffsetX(x);
    this.host.setDraggedOffsetY(y);
    const nextOrder = computeAppearanceNextFontOrder(
      this.host.isFixedIsland(), this.host.getAvailableWidth(), this.host.isMoreSheetMode(),
      this.host.getFrame(), this.fontOrigin, this.fontOriginalOrder, this.fontOriginalIndex,
      this.host.getDraggedFontId(), this.host.getImportLayout(), x, y,
    );
    if (previous !== nextOrder.join('|')) {
      if (useNative) {
        const duration = motionSpecGet('reader.font.reorder.shift')!.durationMs;
        try {
          this.host.getUIContext().animateTo({ duration, curve: this.fontMotionCurve }, (): void => {
            this.host.setPreviewFontOrder(nextOrder);
          });
        } catch (_) {
          this.host.setPreviewFontOrder(nextOrder);
        }
      } else {
        this.host.setPreviewFontOrder(nextOrder);
        this.animatePositions(positions!, motionSpecGet('reader.font.reorder.shift')!.durationMs, 'shift');
      }
    }
  }

  cancelDrag(): void {
    this.stopIslandAutoScroll();
    this.retireOrderPresentation();
    const active = this.host.getDraggedFontId() !== '';
    this.host.setDraggedFontId('');
    this.host.setDraggedOffsetX(0);
    this.host.setDraggedOffsetY(0);
    this.host.setPreviewFontOrder([]);
    this.host.setNativeSettlingOrder([]);
    this.fontOriginalIndex = -1;
    this.fontPointerId = -1;
    this.fontVerification.finish(this.host.getVerificationSession(), 'interrupted');
    this.fontMotionGeneration += 1;
    this.fontTracks.clear();
    this.host.setFontMotionTimeMs(readerMotionNowMs());
    if (active) this.host.onFontReorderActivityChange(false);
  }

  cellPosition(font: ReaderAppearanceFontSlot): ReaderControlAppearancePoint {
    if (this.host.getDraggedFontId() === font) {
      return {
        x: this.fontOrigin.x + this.host.getDraggedOffsetX(),
        y: this.fontOrigin.y + this.host.getDraggedOffsetY(),
      };
    }
    const track = this.fontTracks.get(font);
    return track === undefined ? this.slotPosition(font, this.host.getFrame(), this.host.getFontIds()) :
      track.sample(this.host.getFontMotionTimeMs(), (p: number): number => this.fontMotionCurve.interpolate(p));
  }

  private slotPosition(
    font: ReaderAppearanceFontSlot,
    frame: ReaderControlAppearanceFrame,
    order: ReaderAppearanceFontSlot[],
  ): ReaderControlAppearancePoint {
    if (!this.host.isFixedIsland()) {
      const quick = order.filter((slot: ReaderAppearanceFontSlot): boolean => slot !== 'import');
      const actor = readerControlAppearanceFontActor(
        frame, quick.indexOf(font), order.indexOf(font), font === 'import', this.host.getImportLayout(),
      );
      return this.host.getActorPosition(actor, font !== 'import');
    }
    const inset = this.host.isMoreSheetMode() ? 60 : 16;
    const grid = readerControlIslandFontGrid(Math.max(0, this.host.getAvailableWidth() - inset - TOK_BORDER_W * 2));
    const index = Math.max(0, order.indexOf(font));
    return { x: index % grid.columns * grid.columnStride, y: Math.floor(index / grid.columns) * grid.rowStride };
  }

  private capturePositions(): Map<string, ReaderControlAppearancePoint> {
    const positions: Map<string, ReaderControlAppearancePoint> = new Map();
    for (const font of this.host.getFontIds()) positions.set(font, this.cellPosition(font));
    return positions;
  }

  private animatePositions(
    positions: Map<string, ReaderControlAppearancePoint>,
    duration: number,
    verificationType: 'shift' | 'settle' = 'settle',
    destination?: ReaderAppearanceFontSlot[],
  ): void {
    const now = readerMotionNowMs();
    this.host.setFontMotionTimeMs(now);
    const generation = ++this.fontMotionGeneration;
    this.fontTracks.clear();
    if (this.host.isReduceMotion() || !this.host.isFullInput()) return;
    const session = this.host.getVerificationSession();
    const observing = session?.observing() === true;
    const observedTracks: ReaderControlFontVerificationTrack[] = [];
    const targetOrder = destination ?? this.host.getFontIds();
    const frame = this.host.getFrame();
    for (const font of targetOrder) {
      if (font === this.host.getDraggedFontId()) continue;
      const from = positions.get(font);
      if (from === undefined) continue;
      const to = this.slotPosition(font, frame, targetOrder);
      this.fontTracks.set(font, new MotionPointTrack(from, to, now, duration));
      if (observing) {
        observedTracks.push(new ReaderControlFontVerificationTrack(
          'reader-control-font-' + font, from.x, from.y, to.x, to.y,
        ));
      }
    }
    if (observing) {
      this.fontVerification.begin(session, generation, verificationType, now, duration, targetOrder.slice(), observedTracks);
    }
    this.scheduleFontFrame(generation);
  }

  private scheduleFontFrame(generation: number): void {
    const context = this.host.getUIContext();
    context.postFrameCallback(new ReaderFontMotionFrameCallback((timeNs: number): void => {
      if (generation !== this.fontMotionGeneration) return;
      const session = this.host.getVerificationSession();
      this.fontVerification.observe(session, context, generation, timeNs, this.host.getFontMotionTimeMs(), false);
      this.host.setFontMotionTimeMs(readerMotionNowMs());
      let running = false;
      this.fontTracks.forEach((track: MotionPointTrack): void => {
        if (track.running(this.host.getFontMotionTimeMs())) running = true;
      });
      if (running) {
        this.scheduleFontFrame(generation);
      } else {
        if (this.fontPointerId < 0 && this.pendingFontOrder === undefined) {
          this.fontTracks.clear();
          this.host.onSnapshotChanged();
        }
        if (session?.observing() === true) {
          context.postFrameCallback(new ReaderFontMotionFrameCallback((endpointNs: number): void => {
            if (generation !== this.fontMotionGeneration) return;
            this.fontVerification.observe(session, context, generation, endpointNs, this.host.getFontMotionTimeMs(), true);
            this.fontVerification.finish(session, 'completed');
          }));
        }
      }
    }));
  }

  retireOrderPresentation(): void {
    const pending = this.pendingFontOrder;
    this.pendingFontOrder = undefined;
    pending?.presentation.retire();
  }

  reconcileOrderPresentation(): void {
    const pending = this.pendingFontOrder;
    if (pending?.admitted !== true) return;
    if (!pending.presentation.current()) {
      this.restoreAdmittedPositions();
      return;
    }
    if (this.host.getFontIds().join('|') !== pending.order ||
      normalizeReaderAppearanceFontOrder(this.host.getDisplaySnapshot().fontOrder).join('|') !== pending.order) return;
    this.pendingFontOrder = undefined;
    this.host.setNativeSettlingOrder([]);
    for (const track of this.fontTracks.values()) {
      if (track.running(this.host.getFontMotionTimeMs())) return;
    }
    this.fontTracks.clear();
  }

  private restoreAdmittedPositions(): void {
    this.retireOrderPresentation();
    this.host.setNativeSettlingOrder([]);
    if (this.host.isFeedbackMounted() && this.host.isFullInput() && this.fontTracks.size > 0) {
      this.animatePositions(this.capturePositions(), motionSpecGet('reader.font.reorder.settle')!.durationMs);
    } else {
      this.fontTracks.clear();
    }
  }

  private observeOrderPresentation(order: ReaderAppearanceFontSlot[]): void {
    const presentation = this.host.onFontOrderChange(order);
    const pending: ReaderControlPendingFontOrder = { presentation: presentation, order: order.join('|'), admitted: false };
    this.pendingFontOrder = pending;
    void presentation.displayed.then((displayed: boolean): void => {
      if (this.pendingFontOrder !== pending) return;
      if (displayed) {
        pending.admitted = true;
        this.reconcileOrderPresentation();
        return;
      }
      this.restoreAdmittedPositions();
    });
  }

  settleDrag(commit: boolean): void {
    if (this.host.getDraggedFontId() === '') {
      this.cancelDrag();
      return;
    }
    const next = this.host.getPreviewFontOrder().slice();
    const changed = next.join('|') !==
      normalizeReaderAppearanceFontOrder(this.host.getDisplaySnapshot().fontOrder).join('|');
    if (this.usesNativeReorder()) {
      this.stopIslandAutoScroll();
      this.retireOrderPresentation();
      this.fontMotionGeneration += 1;
      this.fontTracks.clear();
      this.host.onFontReorderActivityChange(false);
      const facts: ReaderControlFontDragRelease = { commit: commit, changed: changed, order: next };
      this.host.getVerificationSession()?.effect('font-reorder', 'drag-released', facts);
      const duration = motionSpecGet('reader.font.reorder.settle')!.durationMs;
      const applySettle = (): void => {
        this.host.setDraggedFontId('');
        this.host.setDraggedOffsetX(0);
        this.host.setDraggedOffsetY(0);
        this.host.setPreviewFontOrder([]);
        this.fontOriginalIndex = -1;
        this.fontPointerId = -1;
        this.host.setNativeSettlingOrder(commit && changed ? next : []);
      };
      try {
        this.host.getUIContext().animateTo({
          duration,
          curve: this.fontMotionCurve,
          onFinish: (): void => {
            if (this.pendingFontOrder === undefined) this.host.setNativeSettlingOrder([]);
          },
        }, applySettle);
      } catch (_) {
        applySettle();
      }
      if (commit && changed) this.observeOrderPresentation(next);
      return;
    }
    const positions = this.capturePositions();
    this.cancelDrag();
    const facts: ReaderControlFontDragRelease = { commit: commit, changed: changed, order: next };
    this.host.getVerificationSession()?.effect('font-reorder', 'drag-released', facts);
    this.animatePositions(positions, motionSpecGet('reader.font.reorder.settle')!.durationMs, 'settle',
      commit ? next : undefined);
    if (commit && changed) this.observeOrderPresentation(next);
  }
}
