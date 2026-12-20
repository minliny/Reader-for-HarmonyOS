import { readerThemeDefinition } from '../../../ui/foundation/ReaderThemeRegistry.ts';
import type {
  ReaderAppearanceAlignment,
  ReaderAppearanceFont,
  ReaderAppearanceFontSlot,
  ReaderAppearanceIndent,
  ReaderAppearanceSnapshot,
  ReaderAppearanceTheme,
} from '../application/ReaderAppearanceState';
import { createReadingPaginationLayoutSignature } from '../application/ReadingPaginationIndex';
import {
  READER_FONT_HARMONYOS_SANS,
  READER_FONT_LXGW_WENKAI_LITE,
  READER_FONT_LXGW_WENKAI_GB_LITE,
  READER_FONT_NOTO_SANS_SC,
  READER_FONT_NOTO_SERIF_SC_REGULAR,
  READER_FONT_SARASA_MONO_SC,
  READER_FONT_SOURCE_HAN_SERIF,
  READER_FONT_ZHUQUE_FANGSONG,
} from '../../../ui/foundation/ReaderFontFamilies.ts';
import type { ReaderReadingLayoutSnapshot } from './ReaderLayoutGeometry';

const FIGMA_BODY_FONT_WEIGHT = 'regular';
const READING_WRITING_MODE = 'horizontal-tb';

export function sameReaderAppearanceLayout(left: ReaderAppearanceSnapshot, right: ReaderAppearanceSnapshot): boolean {
  return readerAppearanceSnapshotFontFamily(left) === readerAppearanceSnapshotFontFamily(right) &&
    left.fontSize === right.fontSize && left.lineHeightMultiplier === right.lineHeightMultiplier &&
    left.paragraphSpacing === right.paragraphSpacing && left.letterSpacing === right.letterSpacing &&
    (left.pageMarginOffset ?? 0) === (right.pageMarginOffset ?? 0) &&
    left.indent === right.indent && left.alignment === right.alignment;
}

export function classifyReaderAppearanceUpdate(previous: ReaderAppearanceSnapshot,
  next: ReaderAppearanceSnapshot): 'layout' | 'palette' | 'controls' {
  if (!sameReaderAppearanceLayout(previous, next)) return 'layout';
  return previous.activeTheme === next.activeTheme ? 'controls' : 'palette';
}

/**
 * Reading-surface values resolve from the shared registry. User correction
 * PH43 makes the original Make V9 swatches authoritative for paper base
 * colors; the earlier separate reading fills are superseded. Existing ink
 * and paper texture effects remain attached to their stable theme IDs.
 */
export type ReaderAppearanceThemeStyle = {
  paperStart: string;
  paperEnd: string;
  ink: string;
  paperTexture: boolean;
  sourcePaperLighting: boolean;
};

export function readerAppearanceThemeStyle(theme: ReaderAppearanceTheme): ReaderAppearanceThemeStyle {
  const value = readerThemeDefinition(theme);
  return themeStyle(value.paperStart, value.paperEnd, value.ink, value.paperTexture, value.sourcePaperLighting);
}

export function readerAppearanceChromeTone(theme: ReaderAppearanceTheme): 'light' | 'dark' {
  return readerThemeDefinition(theme).scheme === 'night' ? 'light' : 'dark';
}

export function readerAppearanceFontFamily(font: ReaderAppearanceFont): string {
  if (font === 'system') {
    // ArkUI's documented default family. Keep this explicit because the same
    // value is part of the non-blank pagination layout signature.
    return READER_FONT_HARMONYOS_SANS;
  }
  if (font === 'sans') {
    return READER_FONT_NOTO_SANS_SC;
  }
  if (font === 'serif') {
    return READER_FONT_NOTO_SERIF_SC_REGULAR;
  }
  if (font === 'kai') {
    return READER_FONT_LXGW_WENKAI_GB_LITE;
  }
  if (font === 'fangSong') {
    return READER_FONT_ZHUQUE_FANGSONG;
  }
  if (font === 'mono') {
    return READER_FONT_SARASA_MONO_SC;
  }
  if (font === 'sourceHanSerif') {
    return READER_FONT_SOURCE_HAN_SERIF;
  }
  if (font === 'lxgwWenKai') {
    return READER_FONT_LXGW_WENKAI_LITE;
  }
  // A custom family is snapshot-scoped and must be resolved through
  // readerAppearanceSnapshotFontFamily(). The enum-only helper remains the
  // built-in preview mapping and therefore fails closed here.
  return READER_FONT_NOTO_SERIF_SC_REGULAR;
}

/**
 * One product-facing name table for both the quick and full Figma font grids.
 * Import becomes the installed custom font only after the Host has admitted it.
 */
export function readerAppearanceFontSlotLabel(
  snapshot: ReaderAppearanceSnapshot,
  font: ReaderAppearanceFontSlot,
): string {
  if (font === 'system') {
    return '系统';
  }
  if (font === 'serif') {
    return '宋体';
  }
  if (font === 'sans') {
    return '黑体';
  }
  if (font === 'kai') {
    return '楷体';
  }
  if (font === 'fangSong') {
    return '仿宋';
  }
  if (font === 'mono') {
    return '等宽';
  }
  if (font === 'sourceHanSerif') {
    return '思源宋体';
  }
  if (font === 'lxgwWenKai') {
    return '霞鹜文楷';
  }
  if (font === 'custom' && snapshot.customFont !== undefined) {
    return snapshot.customFont.displayName;
  }
  return '导入';
}

export function readerAppearanceFontSlotFamily(
  snapshot: ReaderAppearanceSnapshot,
  font: ReaderAppearanceFontSlot,
): string {
  if (font === 'import') {
    return READER_FONT_NOTO_SANS_SC;
  }
  if (font === 'custom') return snapshot.customFont?.familyName ?? READER_FONT_NOTO_SANS_SC;
  return readerAppearanceFontFamily(font);
}

export function readerAppearanceSnapshotFontFamily(snapshot: ReaderAppearanceSnapshot): string {
  if (snapshot.font === 'custom' && snapshot.customFont !== undefined) {
    return snapshot.customFont.familyName;
  }
  return readerAppearanceFontFamily(snapshot.font);
}

export type ReaderFontAvailability = 'loaded' | 'fallback' | 'pending';

/** Render with the requested family only when its real font file loaded. */
export function readerAppearanceRenderFontFamily(family: string, loaded: boolean): string {
  return loaded ? family : READER_FONT_HARMONYOS_SANS;
}

/** The import slot is an action button, never a missing font face. */
export function readerAppearanceFontSlotDisplayStatus(
  font: ReaderAppearanceFontSlot,
  availability: ReaderFontAvailability,
): ReaderFontAvailability | 'action' {
  return font === 'import' ? 'action' : availability;
}

/** Honest substitution notice guiding users to the existing custom-font importer. */
export function readerAppearanceFontFallbackNotice(
  snapshot: ReaderAppearanceSnapshot,
  selectedStatus: ReaderFontAvailability,
  missingSlotCount: number,
): string {
  if (selectedStatus === 'fallback') {
    const label = readerAppearanceFontSlotLabel(snapshot, snapshot.font);
    return `未检测到「${label}」字体文件，当前由系统字体替代；可导入本地 .ttf/.otf 字体`;
  }
  if (missingSlotCount > 0) {
    return '虚线字体缺少外置文件，选用时将由系统字体替代；可导入本地 .ttf/.otf 字体';
  }
  return '';
}

export function readerAppearanceLineHeight(snapshot: ReaderAppearanceSnapshot): number {
  return snapshot.fontSize * snapshot.lineHeightMultiplier;
}

export function readerAppearanceFontScale(snapshot: ReaderAppearanceSnapshot): number {
  return snapshot.fontSize / 18;
}

export function isReaderOpeningFullWidthPunctuation(text: string): boolean {
  return /^[“‘「『（《【〈〔〖]/.test(text);
}

export function readerAppearanceParagraphIndent(
  fontSize: number,
  indent: ReaderAppearanceIndent,
): number {
  if (indent === 'single') {
    return fontSize;
  }
  return indent === 'firstLine' ? fontSize * 2 : 0;
}

export function readerAppearanceParagraphOpticalIndent(
  fontSize: number,
  indent: ReaderAppearanceIndent,
  text?: string,
): number {
  const base = readerAppearanceParagraphIndent(fontSize, indent);
  if (base <= 0 || text === undefined || text.length === 0 || !isReaderOpeningFullWidthPunctuation(text)) {
    return base;
  }
  return Math.max(0, base - fontSize * 0.5);
}

export function createNativeReadingPaginationLayoutSignature(
  layout: ReaderReadingLayoutSnapshot,
  appearance: ReaderAppearanceSnapshot,
  punctuationOverflow: boolean = false,
): string {
  const shaping = punctuationOverflow ? 'native-paragraph-v4|punctuation-overflow|' : 'native-paragraph-v4|';
  return shaping + createReadingPaginationLayoutSignature({
    deviceForm: layout.widthClass === 'expanded' ? 'tablet' : 'phone',
    viewportWidth: layout.viewportWidth,
    viewportHeight: layout.viewportHeight,
    fontFamily: readerAppearanceSnapshotFontFamily(appearance),
    fontWeight: FIGMA_BODY_FONT_WEIGHT,
    fontSize: appearance.fontSize,
    fontScale: readerAppearanceFontScale(appearance) * layout.systemFontScale,
    lineHeight: readerAppearanceLineHeight(appearance),
    topInset: layout.contentTop,
    bottomInset: layout.contentBottom,
    leftInset: layout.contentLeft,
    rightInset: layout.contentRight,
    titleLineHeight: layout.titleLineHeightFp,
    titleToBodySpacing: layout.titleToBodySpacingVp,
    paragraphSpacing: appearance.paragraphSpacing,
    paragraphIndent: readerAppearanceParagraphIndent(appearance.fontSize, appearance.indent),
    letterSpacing: appearance.letterSpacing,
    textAlignment: appearance.alignment,
    writingMode: READING_WRITING_MODE,
  });
}

/**
 * The visible reader is projected as one Text node per already-measured line.
 * ArkUI's paragraph-level textIndent is therefore not a reliable primitive
 * for that surface.  Use explicit ideographic spaces in both the hidden
 * measurement text and the visible first-line Text so both layouts share the
 * same one-character/two-character contract without changing Core offsets.
 */
export function readerAppearanceParagraphIndentPrefix(
  indent: ReaderAppearanceIndent,
): string {
  if (indent === 'single') {
    return '\u3000';
  }
  return indent === 'firstLine' ? '\u3000\u3000' : '';
}

export function readerAppearanceParagraphDisplayText(
  text: string,
  isParagraphStart: boolean,
  indent: ReaderAppearanceIndent,
): string {
  return isParagraphStart ? `${readerAppearanceParagraphIndentPrefix(indent)}${text}` : text;
}

export function readerAppearanceParagraphContentScalarOffset(
  displayScalarOffset: number,
  contentScalarCount: number,
  isParagraphStart: boolean,
  indent: ReaderAppearanceIndent,
): number {
  const prefixScalarCount = isParagraphStart ? readerAppearanceParagraphIndentPrefix(indent).length : 0;
  return Math.max(0, Math.min(contentScalarCount, displayScalarOffset - prefixScalarCount));
}

export function readerAppearanceUsesJustify(alignment: ReaderAppearanceAlignment): boolean {
  return alignment === 'justify';
}

function themeStyle(
  paperStart: string,
  paperEnd: string,
  ink: string,
  paperTexture: boolean,
  sourcePaperLighting: boolean,
): ReaderAppearanceThemeStyle {
  return { paperStart, paperEnd, ink, paperTexture, sourcePaperLighting };
}
