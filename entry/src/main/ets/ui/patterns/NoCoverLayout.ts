export type NoCoverVariant = 'novel' | 'comic';
export type NoCoverDensity = 'micro' | 'compact' | 'regular' | 'large';
export type NoCoverTextAlign = 'center' | 'start';
export type NoCoverWordBreak = 'break-all' | 'break-word';
export type NoCoverVerticalAlign = 'center' | 'top';

export interface NoCoverRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface NoCoverTitleMeasure {
  readonly visualUnits: number;
  readonly preferWordBreak: boolean;
}

export interface NoCoverTitleLayout {
  readonly text: string;
  readonly box: NoCoverRect;
  readonly fontSizeVp: number;
  readonly lineHeightVp: number;
  readonly letterSpacingVp: number;
  readonly fontWeight: number;
  readonly maxLines: number;
  readonly textAlign: NoCoverTextAlign;
  readonly verticalAlign: NoCoverVerticalAlign;
  readonly opticalPaddingTopVp: number;
  readonly wordBreak: NoCoverWordBreak;
}

export interface NoCoverTopTagLayout {
  readonly show: boolean;
  readonly text: string;
  readonly box: NoCoverRect;
  readonly fontSizeVp: number;
  readonly lineHeightVp: number;
  readonly letterSpacingVp: number;
}

export interface NoCoverFooterLayout {
  readonly showRule: boolean;
  readonly rule: NoCoverRect;
  readonly showText: boolean;
  readonly text: string;
  readonly textBox: NoCoverRect;
  readonly fontSizeVp: number;
  readonly lineHeightVp: number;
}

export interface NoCoverWatermarkLayout {
  readonly show: boolean;
  readonly glyph: string;
  readonly fontSizeVp: number;
  readonly lineHeightVp: number;
  readonly rotationDeg: number;
  readonly offsetRightVp: number;
  readonly offsetBottomVp: number;
}

export interface NoCoverFooterInsets {
  readonly bottom: number;
  readonly right: number;
  readonly scale: number;
}

export interface NoCoverLayoutMetrics {
  readonly width: number;
  readonly height: number;
  readonly cornerRadius: number;
  readonly variant: NoCoverVariant;
  readonly density: NoCoverDensity;
  readonly kindText: string;
  readonly topBarHeightVp: number;
  readonly spineCreaseWidthVp: number;
  readonly footerBottomInsetVp: number;
  readonly footerRightInsetVp: number;
  readonly topTag: NoCoverTopTagLayout;
  readonly title: NoCoverTitleLayout;
  readonly footer: NoCoverFooterLayout;
  readonly watermark: NoCoverWatermarkLayout;
}

const ZERO_RECT: NoCoverRect = { x: 0, y: 0, width: 0, height: 0 };
const LOCAL_FORMAT_PATTERN = /^(?:本地\s*)?(TXT|EPUB|MOBI|AZW3|AZW|KF8|PDF)$/i;
const EDITION_SUFFIX_PATTERN = /[（(][^）)]*(?:精校|全本|完结|未删减|校对|典藏|修订)[^）)]*[）)]$/i;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function finitePositive(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function isWhitespaceCodePoint(cp: number): boolean {
  return cp === 0x20 || cp === 0x09 || cp === 0x0A || cp === 0x0D || cp === 0x3000;
}

function isNarrowAsciiPunctuation(cp: number): boolean {
  return cp === 0x2E || cp === 0x2C || cp === 0x3A || cp === 0x3B || cp === 0x27 ||
    cp === 0x21 || cp === 0x7C || cp === 0x2D || cp === 0x2F || cp === 0x28 ||
    cp === 0x29 || cp === 0x5B || cp === 0x5D;
}

export function noCoverDisplayTitle(title: string | undefined): string {
  let cleaned = (title ?? '').trim().replace(EDITION_SUFFIX_PATTERN, '').trim();
  if (cleaned.startsWith('《') && cleaned.endsWith('》')) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  cleaned = cleaned.replace(EDITION_SUFFIX_PATTERN, '').trim();
  return cleaned.length > 0 ? cleaned : '未命名';
}

function isCjkLetterCodePoint(cp: number): boolean {
  return (cp >= 0x4E00 && cp <= 0x9FFF) ||
    (cp >= 0x3400 && cp <= 0x4DBF) ||
    (cp >= 0x3040 && cp <= 0x30FF) ||
    (cp >= 0xAC00 && cp <= 0xD7AF) ||
    (cp >= 0x20000 && cp <= 0x2EBEF);
}

export function noCoverHeroGlyph(title: string | undefined): string {
  const display = noCoverDisplayTitle(title);
  if (display === '未命名') return '书';
  const chars = Array.from(display);
  for (const ch of chars) {
    const cp = ch.codePointAt(0);
    if (cp !== undefined && isCjkLetterCodePoint(cp)) return ch;
  }
  for (const ch of chars) {
    const cp = ch.codePointAt(0);
    if (cp !== undefined && ((cp >= 0x41 && cp <= 0x5A) || (cp >= 0x61 && cp <= 0x7A) || (cp >= 0x30 && cp <= 0x39))) {
      return ch;
    }
  }
  return chars[0] ?? '书';
}

export function noCoverVariant(kindLabel: string | undefined): NoCoverVariant {
  const normalized = (kindLabel ?? '').trim().toLowerCase();
  return normalized === '漫画' || normalized === 'manga' ? 'comic' : 'novel';
}

export function noCoverResolvedKindLabel(kindLabel: string | undefined, variant: NoCoverVariant): string {
  const trimmed = (kindLabel ?? '').trim();
  if (variant === 'comic') return '漫画';
  const formatMatch = LOCAL_FORMAT_PATTERN.exec(trimmed);
  if (formatMatch !== null) return formatMatch[1].toUpperCase();
  return trimmed;
}

export function noCoverTopTag(kindLabel: string | undefined, variant: NoCoverVariant): string {
  if (variant === 'comic') return 'MANGA';
  const trimmed = (kindLabel ?? '').trim();
  const formatMatch = LOCAL_FORMAT_PATTERN.exec(trimmed);
  if (formatMatch !== null) return formatMatch[1].toUpperCase();
  if (trimmed === '有声' || trimmed.toLowerCase() === 'audio') return 'AUDIO';
  return 'NOVEL';
}

export function noCoverCleanAuthor(author: string | undefined): string {
  let cleaned = (author ?? '').trim().replace(/^作\s*者\s*[:：]\s*/, '').trim();
  const lastBreak = Math.max(cleaned.lastIndexOf('\r'), cleaned.lastIndexOf('\n'));
  if (lastBreak >= 0 && cleaned.slice(lastBreak + 1).trim() === '进入作者主页 →' &&
    cleaned.slice(0, lastBreak).trim().length > 0) {
    cleaned = cleaned.slice(0, lastBreak).trim();
  }
  const lower = cleaned.toLowerCase();
  if (cleaned.length === 0 || cleaned === '未知' || cleaned === '未知作者' || cleaned === '佚名' || lower === 'unknown') {
    return '';
  }
  return cleaned;
}

export function noCoverFooterText(
  author: string | undefined,
  kindLabel: string | undefined,
  variant: NoCoverVariant,
): string {
  const cleanedAuthor = noCoverCleanAuthor(author);
  if (cleanedAuthor.length > 0) return cleanedAuthor;
  if (variant === 'comic') return '漫画';
  const resolvedKind = noCoverResolvedKindLabel(kindLabel, variant);
  return resolvedKind.length > 0 ? resolvedKind : '小说';
}

export function noCoverFooterInsets(coverWidth: number, coverHeight: number): NoCoverFooterInsets {
  const width = finitePositive(coverWidth);
  const height = finitePositive(coverHeight);
  if (width <= 0 || height <= 0) {
    return { bottom: 0, right: 0, scale: 1 };
  }
  const u = Math.min(width / 90, height / 124);
  return {
    bottom: clamp(u * 10.5, 5.5, 16),
    right: clamp(u * 7.5, 4.5, 13),
    scale: clamp(u, 0.9, 1.35),
  };
}

export function estimateNoCoverTitleUnits(title: string): NoCoverTitleMeasure {
  const normalized = noCoverDisplayTitle(title);
  let visualUnits = 0;
  let cjkCount = 0;
  let latinCount = 0;
  let hasWordBreakPunct = false;
  let previousSpace = false;

  let index = 0;
  while (index < normalized.length) {
    const cp = normalized.codePointAt(index);
    if (cp === undefined) break;
    index += cp > 0xFFFF ? 2 : 1;

    if (isWhitespaceCodePoint(cp)) {
      if (!previousSpace) {
        visualUnits += 0.36;
        previousSpace = true;
      }
      hasWordBreakPunct = true;
      continue;
    }
    previousSpace = false;

    if (cp >= 0x2E80) {
      visualUnits += 1.0;
      cjkCount += 1;
    } else if ((cp >= 0x41 && cp <= 0x5A) || (cp >= 0x30 && cp <= 0x39)) {
      visualUnits += 0.64;
      latinCount += 1;
    } else if (cp >= 0x61 && cp <= 0x7A) {
      visualUnits += 0.54;
      latinCount += 1;
    } else if (isNarrowAsciiPunctuation(cp)) {
      visualUnits += 0.36;
      if (cp === 0x2D || cp === 0x2F) hasWordBreakPunct = true;
    } else {
      visualUnits += 0.72;
    }
  }

  const preferWordBreak = hasWordBreakPunct && latinCount >= 4 && latinCount > cjkCount;
  return {
    visualUnits: Math.max(1, visualUnits),
    preferWordBreak,
  };
}

/**
 * D2 responsive density tiers:
 * - 'micro' (< 52vp) & 'compact' (52..<68vp): Tier S -> short divider bar, author hidden.
 * - 'regular' (68..<120vp) & 'large' (>= 120vp): Tier M/L -> divider hairline + 1-line author/fallback.
 */
function resolveDensity(width: number): NoCoverDensity {
  if (width < 52) return 'micro';
  if (width < 68) return 'compact';
  if (width < 120) return 'regular';
  return 'large';
}

function solveTitleLayout(
  titleBox: NoCoverRect,
  text: string,
  measure: NoCoverTitleMeasure,
  variant: NoCoverVariant,
  density: NoCoverDensity,
  u: number,
): NoCoverTitleLayout {
  const fontWeight = variant === 'comic' ? 800 : 700;
  if (titleBox.width <= 0 || titleBox.height <= 0 || u <= 0) {
    return {
      text,
      box: titleBox,
      fontSizeVp: 8,
      lineHeightVp: 10,
      letterSpacingVp: 0,
      fontWeight,
      maxLines: 1,
      textAlign: 'start',
      verticalAlign: 'top',
      opticalPaddingTopVp: 0,
      wordBreak: measure.preferWordBreak ? 'break-word' : 'break-all',
    };
  }

  let baseUnits = 11.4;
  if (measure.visualUnits <= 4) {
    baseUnits = variant === 'comic' ? 14.8 : 14.4;
  } else if (measure.visualUnits <= 8) {
    baseUnits = variant === 'comic' ? 13.8 : 13.5;
  } else if (measure.visualUnits <= 15) {
    baseUnits = 12.6;
  } else {
    baseUnits = 11.6;
  }

  const floorForDensity = density === 'micro' ? 7.5 : density === 'compact' ? 9.2 : density === 'regular' ? 10.5 : 13.0;
  const ceilingForDensity = density === 'micro' ? 10.5 : density === 'compact' ? 12.2 : density === 'regular' ? 16.5 : 24.0;
  const minFontVp = Math.min(floorForDensity, Math.max(1, titleBox.height * 0.65));
  let fontSizeVp = clamp(baseUnits * u, minFontVp, ceilingForDensity);

  const densityLineCap = density === 'micro' || density === 'compact' ? 2 : density === 'regular' ? 3 : 4;
  const lineRatio = variant === 'comic' ? 1.24 : 1.26;

  for (let step = 0; step < 8; step++) {
    const charsPerLine = Math.max(1.5, titleBox.width / (fontSizeVp * 1.03));
    const neededLines = Math.min(densityLineCap, Math.max(1, Math.ceil(measure.visualUnits / charsPerLine)));
    if (neededLines * fontSizeVp * lineRatio <= titleBox.height + 0.4 || fontSizeVp <= minFontVp) {
      break;
    }
    fontSizeVp = Math.max(minFontVp, fontSizeVp * 0.92);
  }

  let lineHeightVp = fontSizeVp * lineRatio;
  if (lineHeightVp > titleBox.height + 0.4) {
    lineHeightVp = titleBox.height;
    fontSizeVp = Math.min(fontSizeVp, titleBox.height * 0.85);
  }

  const fitLines = Math.floor((titleBox.height + 0.4) / Math.max(0.5, lineHeightVp));
  const maxLines = Math.max(1, Math.min(densityLineCap, fitLines));

  return {
    text,
    box: titleBox,
    fontSizeVp,
    lineHeightVp,
    letterSpacingVp: 0,
    fontWeight,
    maxLines,
    textAlign: 'start',
    verticalAlign: 'top',
    opticalPaddingTopVp: 0,
    wordBreak: measure.preferWordBreak ? 'break-word' : 'break-all',
  };
}

export function computeNoCoverLayout(
  coverWidth: number,
  coverHeight: number,
  title: string | undefined,
  kindLabel: string | undefined,
  requestedRadius: number = 8,
  reserveTopBadge: boolean = false,
  author: string | undefined = '',
): NoCoverLayoutMetrics {
  const width = finitePositive(coverWidth);
  const height = finitePositive(coverHeight);
  const variant = noCoverVariant(kindLabel);
  const kindText = noCoverResolvedKindLabel(kindLabel, variant);
  const displayTitle = noCoverDisplayTitle(title);
  const heroGlyph = noCoverHeroGlyph(title);
  const topTagText = noCoverTopTag(kindLabel, variant);
  const footerText = noCoverFooterText(author, kindLabel, variant);
  const density = resolveDensity(width);
  const defaultRadius = width < 56 ? 5 : width < 72 ? 6 : 8;
  const safeRequested = Number.isFinite(requestedRadius) && requestedRadius >= 0 ? requestedRadius : 8;
  const cornerRadius = width > 0 && height > 0 ? Math.min(safeRequested, defaultRadius) : 0;

  if (width <= 0 || height <= 0) {
    const measure = estimateNoCoverTitleUnits(displayTitle);
    return {
      width: 0,
      height: 0,
      cornerRadius: 0,
      variant,
      density,
      kindText,
      topBarHeightVp: 0,
      spineCreaseWidthVp: 0,
      footerBottomInsetVp: 0,
      footerRightInsetVp: 0,
      topTag: {
        show: false,
        text: topTagText,
        box: ZERO_RECT,
        fontSizeVp: 7,
        lineHeightVp: 8,
        letterSpacingVp: 0.4,
      },
      title: solveTitleLayout(ZERO_RECT, displayTitle, measure, variant, density, 0),
      footer: {
        showRule: false,
        rule: ZERO_RECT,
        showText: false,
        text: footerText,
        textBox: ZERO_RECT,
        fontSizeVp: 8,
        lineHeightVp: 10,
      },
      watermark: {
        show: false,
        glyph: heroGlyph,
        fontSizeVp: 32,
        lineHeightVp: 32,
        rotationDeg: variant === 'comic' ? -6 : 0,
        offsetRightVp: 0,
        offsetBottomVp: 0,
      },
    };
  }

  const u = Math.min(width / 90, height / 124);
  const footerInsets = noCoverFooterInsets(width, height);
  const isSmallTier = density === 'micro' || density === 'compact';

  const topBarHeightVp = isSmallTier ? 3.0 : density === 'regular' ? 3.5 : 4.2;
  const spineCreaseWidthVp = clamp(u * 7.5, 5.0, 10.0);
  const padX = density === 'micro' ? 5.5 : density === 'compact' ? 7.0 : clamp(u * 10.2, 9.0, 16.0);
  const padBottom = density === 'micro' ? 5.0 : density === 'compact' ? 6.5 : clamp(u * 9.0, 7.5, 14.0);

  // Top-left micro tag (NOVEL / EPUB / TXT / MANGA), shifted down when grid update badge is active.
  const showTopTag = height >= 56 && width >= 42;
  const tagFontSizeVp = density === 'micro' ? 7.0 : density === 'compact' ? 8.0 : clamp(u * 9.0, 8.5, 11.5);
  const tagLineHeightVp = tagFontSizeVp * 1.18;
  const tagLetterSpacingVp = variant === 'comic' ? clamp(u * 0.85, 0.45, 1.3) : clamp(u * 0.6, 0.3, 1.0);
  const naturalTagY = topBarHeightVp + clamp(u * 6.5, 3.8, 10.0);
  const tagY = reserveTopBadge && width >= 76 ? Math.max(29.0, naturalTagY) : naturalTagY;
  const topTag: NoCoverTopTagLayout = {
    show: showTopTag,
    text: topTagText,
    box: showTopTag
      ? { x: padX, y: tagY, width: Math.max(0, width - padX * 2), height: tagLineHeightVp }
      : ZERO_RECT,
    fontSizeVp: tagFontSizeVp,
    lineHeightVp: tagLineHeightVp,
    letterSpacingVp: tagLetterSpacingVp,
  };

  // Footer: Tier M/L (>= 68vp) shows hairline divider + author/fallback; Tier S (< 68vp) shows short accent bar only.
  let footer: NoCoverFooterLayout;
  let footerTopY: number;
  if (!isSmallTier) {
    const footerFontSizeVp = clamp(u * 9.4, 8.6, 12.2);
    const footerLineHeightVp = footerFontSizeVp * 1.26;
    const maxRight = Math.min(width - padX, width * 0.58);
    const textWidth = Math.max(0, maxRight - padX);
    const textY = Math.max(0, height - padBottom - footerLineHeightVp);
    const ruleGap = clamp(u * 3.4, 2.4, 5.2);
    const ruleY = Math.max(0, textY - ruleGap - 0.8);
    footer = {
      showRule: textWidth > 0,
      rule: textWidth > 0 ? { x: padX, y: ruleY, width: textWidth, height: 0.8 } : ZERO_RECT,
      showText: textWidth > 0,
      text: footerText,
      textBox: textWidth > 0 ? { x: padX, y: textY, width: textWidth, height: footerLineHeightVp } : ZERO_RECT,
      fontSizeVp: footerFontSizeVp,
      lineHeightVp: footerLineHeightVp,
    };
    footerTopY = ruleY;
  } else {
    const shortRuleWidth = Math.min(clamp(width * 0.20, 9.5, 13.0), Math.max(0, width - padX * 2));
    const ruleY = Math.max(0, height - padBottom - 1.5);
    footer = {
      showRule: shortRuleWidth > 0,
      rule: shortRuleWidth > 0 ? { x: padX, y: ruleY, width: shortRuleWidth, height: 1.5 } : ZERO_RECT,
      showText: false,
      text: footerText,
      textBox: ZERO_RECT,
      fontSizeVp: 8,
      lineHeightVp: 10,
    };
    footerTopY = ruleY;
  }

  // Title box between top tag and footer divider.
  const tagGap = showTopTag ? clamp(u * 3.6, 2.4, 5.6) : 0;
  const rawTitleY = showTopTag
    ? topTag.box.y + topTag.box.height + tagGap
    : (reserveTopBadge && width >= 76 ? 30.0 : topBarHeightVp + clamp(u * 7.5, 4.5, 11.5));
  const titleY = reserveTopBadge && width >= 76 ? Math.max(30.0, rawTitleY) : rawTitleY;
  const footerClearance = clamp(u * 4.5, 3.0, 7.5);
  const titleBottomY = Math.max(titleY, footerTopY - footerClearance);
  const titleBox: NoCoverRect = {
    x: padX,
    y: titleY,
    width: Math.max(0, width - padX * 2),
    height: Math.max(0, titleBottomY - titleY),
  };

  const wmFontSizeVp = Math.round(clamp(width * 0.78, 30, 152));
  const watermark: NoCoverWatermarkLayout = {
    show: width >= 40 && height >= 54,
    glyph: heroGlyph,
    fontSizeVp: wmFontSizeVp,
    lineHeightVp: wmFontSizeVp,
    rotationDeg: variant === 'comic' ? -6 : 0,
    offsetRightVp: variant === 'comic' ? clamp(width * 0.04, 1.5, 6.0) : clamp(width * 0.055, 2.0, 8.0),
    offsetBottomVp: variant === 'comic' ? clamp(height * 0.055, 3.0, 12.0) : clamp(height * 0.075, 4.0, 16.0),
  };

  const measure = estimateNoCoverTitleUnits(displayTitle);
  return {
    width,
    height,
    cornerRadius,
    variant,
    density,
    kindText,
    topBarHeightVp,
    spineCreaseWidthVp,
    footerBottomInsetVp: footerInsets.bottom,
    footerRightInsetVp: footerInsets.right,
    topTag,
    title: solveTitleLayout(titleBox, displayTitle, measure, variant, density, u),
    footer,
    watermark,
  };
}
