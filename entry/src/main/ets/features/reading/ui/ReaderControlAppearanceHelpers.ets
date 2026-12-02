import { FrameCallback } from '@kit.ArkUI';
import type { MotionActor } from './ReaderControlVerificationMotion';
import { READER_LAYOUT_DEBUG_BUILD } from '../../../ui/foundation/ReaderLayoutInvariantSignals';
import {
  readerControlAppearanceMetricLabel,
  readerControlAppearanceMetricValue,
  readerControlAppearanceSelectValue,
  type ReaderControlAppearanceMinimumInput,
} from './ReaderControlAppearanceMinimum';
import {
  type ReaderAppearanceFontSlot,
  type ReaderAppearanceIndent,
  type ReaderAppearanceMetric,
  type ReaderAppearanceSnapshot,
  type ReaderAppearanceStepDirection,
} from '../application/ReaderAppearanceState';
import type { ReaderChineseConversionMode } from '../../../common/reading/ReaderChineseConversionTypes';
import type { ReaderControlFontOrderPresentation } from './ReaderControlPresentationCoordinator';
import type { ReaderControlAppearanceMinimumProfile } from './ReaderControlAppearanceGeometry';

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
