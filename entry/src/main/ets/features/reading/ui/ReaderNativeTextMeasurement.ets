import { typeNode, LengthMetrics } from '@ohos.arkui.node';
import { UIContext } from '@ohos.arkui.UIContext';
import deviceInfo from '@ohos.deviceInfo';
import { i18n } from '@kit.LocalizationKit';
import { readerHarmonyCapabilities } from '../../../common/HarmonyCapabilityProbe';
import type { ReaderNativeTextStyle } from '../presentation/ReadingPhysicalPageModels';

// The chapter heading is part of the reading layout contract. Keep its size
// beside native shaping so rendering and pagination cannot drift apart when
// the selected reading family changes.
export const READER_CHAPTER_TITLE_FONT_SIZE_FP: number = 23;

export type { ReaderNativeTextStyle } from '../presentation/ReadingPhysicalPageModels';

// Identity belongs to the shaped node, not to a later presentation recipe.
// Ink is deliberately absent: changing theme must not invalidate geometry.
const nativeTextGeometry: WeakMap<typeNode.Text, string> = new WeakMap();
const nativeTextContent: WeakMap<typeNode.Text, string> = new WeakMap();
const nativeTextRightPaintOutset: WeakMap<typeNode.Text, number> = new WeakMap();
export function readerNativeTextGeometryKey(style: ReaderNativeTextStyle): string {
  return JSON.stringify(['v4', style.widthVp, style.fontFamily, style.fontSize, style.fontWeight,
    style.lineHeight, style.letterSpacing, style.alignment, style.breakAll,
    style.bookBody === true, style.indentVp ?? 0, style.direction ?? null, style.extraLineSpacingVp ?? 0,
    style.bookBody === true && style.punctuationOverflow === true, style.rightPaintOutsetVp ?? 0]);
}
export function readerNativeTextNodeGeometry(node: typeNode.Text): string | undefined {
  return nativeTextGeometry.get(node);
}
export function readerNativeTextNodeContent(node: typeNode.Text): string | undefined {
  return nativeTextContent.get(node);
}
export function readerNativeTextRightPaintOutset(node: typeNode.Text): number {
  return nativeTextRightPaintOutset.get(node) ?? 0;
}

export function readerNativeBodyPunctuationAvailable(): boolean {
  if (!readerHarmonyCapabilities().api26) return false;
  try {
    const preferred = i18n.System.getAppPreferredLanguage();
    const language = preferred.length === 0 || preferred === 'default' ? i18n.System.getSystemLanguage() : preferred;
    return new Intl.Locale(language).maximize().language === 'zh';
  } catch (_) {
    return false;
  }
}

/** Bounded platform adapter. Text shaping remains entirely in ArkUI, using
 * the same attributes and original measurement string as the former tree.
 * The caller must have completed font loading before entering this owner. */
export class ReaderNativeTextMeasurement {
  private nodes: typeNode.Text[] = [];
  private controllers: TextController[] = [];

  measure(context: UIContext, content: string, controller: TextController, style: ReaderNativeTextStyle): void {
    if (!Number.isFinite(style.widthVp) || style.widthVp <= 0) throw new Error('NATIVE_TEXT_WIDTH_INVALID');
    const node = typeNode.createNode(context, 'Text');
    this.nodes.push(node);
    this.controllers.push(controller);
    try {
      node.initialize(content, { controller });
      node.attribute.width(style.widthVp).fontFamily(style.fontFamily)
        .fontWeight(style.fontWeight).fontSize(style.fontSize).lineHeight(style.lineHeight)
        .halfLeading(true)
        .letterSpacing(style.letterSpacing).fontColor(style.color).textAlign(style.alignment);
      if (style.bookBody === true) {
        // ArkUI shapes the original text in place. Auto-spacing never inserts
        // characters into the scalar/UTF-16 coordinates used by progress.
        const attribute = node.attribute;
        attribute.fontFeature('"chws" 1');
        attribute.enableAutoSpacing?.(true);
        attribute.fallbackLineSpacing?.(true);
        attribute.compressLeadingPunctuation?.(true);
        attribute.optimizeTrailingSpace?.(true);
        const outsetPx = context.vp2px(style.rightPaintOutsetVp ?? 0);
        if (Number.isFinite(outsetPx) && outsetPx > 0) {
          node.commonAttribute.clip(false);
          nativeTextRightPaintOutset.set(node, outsetPx);
        }
        if (style.punctuationOverflow === true && deviceInfo.distributionOSApiVersion >= 260000) {
          try {
            if (deviceInfo.apiAvailable('26.0.0') && attribute.punctuationOverflow !== undefined) {
              attribute.punctuationOverflow(true);
              attribute.orphanCharOptimization?.(true);
            }
          } catch (_) { /* The standard Text measurement remains available. */ }
        }
      }
      if (style.breakAll) node.attribute.wordBreak(WordBreak.BREAK_ALL);
      if (style.indentVp !== undefined) node.attribute.textIndent(style.indentVp);
      if (style.direction !== undefined) node.attribute.direction(style.direction);
      if (style.extraLineSpacingVp !== undefined) node.attribute.lineSpacing(
        LengthMetrics.vp(style.extraLineSpacingVp), { onlyBetweenLines: true });
      const width = context.vp2px(style.widthVp);
      node.measure({ minSize: { width, height: 0 }, maxSize: { width, height: 1048576 },
        percentReference: { width, height: 1048576 } });
      node.layout({ x: 0, y: 0 });
      if (controller.getLayoutManager().getLineCount() === 0) throw new Error('NATIVE_TEXT_LAYOUT_UNAVAILABLE');
      nativeTextGeometry.set(node, readerNativeTextGeometryKey(style));
      nativeTextContent.set(node, content);
    } catch (error) {
      this.clear();
      throw error as Error;
    }
  }

  /** Transfers the measured node, not its text or a rebuilt display tree.
   * The recipient must detach and dispose it; clear owns only untaken nodes. */
  take(controller: TextController): typeNode.Text {
    const index = this.controllers.indexOf(controller);
    if (index < 0) throw new Error('NATIVE_TEXT_OWNERSHIP_MISSING');
    this.controllers.splice(index, 1);
    return this.nodes.splice(index, 1)[0];
  }

  clear(): void {
    for (const node of this.nodes) node.dispose();
    this.nodes = [];
    this.controllers = [];
  }
}
