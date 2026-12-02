import { ReaderAppearancePixelProbe } from '../../../app/diagnostics/ReaderAppearancePixelProbe';
import { readerFontFamilyReady } from '../../../ui/foundation/ReaderFonts';
import { readerAppColor } from '../../../ui/foundation/ReaderThemeRegistry';
import { appearanceSelectMenuPosition, type AppearanceSelectMenuPosition } from '../../../ui/controls/ReaderSelectAppearanceStyle';
import { readerControlMotionClipPath, readerControlMotionClipRects, type ReaderControlMotionClipRect } from './ReaderControlMotionPresentation';
import { readReaderControlNativeActor } from './ReaderControlVerificationMotion';
import type { ReaderControlVerificationSession } from './ReaderControlVerificationSession';
import {
  moveReaderAppearanceFontSlot,
  type ReaderAppearanceFontSlot,
  type ReaderAppearanceSnapshot,
} from '../application/ReaderAppearanceState';
import { readerAppearanceFontSlotFamily, readerAppearanceFontSlotLabel } from './ReaderAppearanceRenderStyle';
import type { ReaderChineseConversionMode } from '../../../common/reading/ReaderChineseConversionTypes';
import {
  readerControlAppearanceMinimumFacts,
  type ReaderControlAppearanceFontMinimumInput,
  type ReaderControlAppearanceMinimumInput,
} from './ReaderControlAppearanceMinimum';
import { readerAppearanceSelectOptions } from './ReaderControlAppearanceHelpers';
import {
  readerControlAppearanceFontActor,
  readerControlAppearanceFontDropIndex,
  readerControlIslandFontGrid,
  sampleReaderControlAppearance,
  type ReaderControlAppearanceFrame,
  type ReaderControlAppearanceImportLayout,
  type ReaderControlAppearanceMinimumProfile,
} from './ReaderControlAppearanceGeometry';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import {
  ReaderFontMotionFrameCallback,
  type ReaderAppearanceScrollPair,
  type ReaderControlAppearancePoint,
  type ReaderControlSelectNativeFrame,
  type ReaderControlSelectNativeTrace,
} from './ReaderControlAppearanceHelpers';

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
