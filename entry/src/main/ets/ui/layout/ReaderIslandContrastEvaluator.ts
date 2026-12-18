import { normalizeReaderNavigationPreferences, resolveReaderModalScrimSpec, type ReaderNavigationPreferences }
  from '../../common/HarmonyCapabilityPolicy';
import { readerIslandControlPaint } from '../foundation/ReaderIslandControlPaint';
import type { ReaderIslandControlTone } from '../foundation/ReaderIslandControlPaint';
import { READER_THEME_DEFINITIONS, readerAppColor, type ReaderThemeDefinition } from '../foundation/ReaderThemeRegistry';
import {
  readerDialogSurfacePaint,
  readerFrostedContentSheetFill,
  readerIslandCardPaint,
  readerReadingPanelPaint,
  readerSurfaceLayerSpec,
  type ReaderSurfaceLayerSpec,
  type ReaderSurfaceMaterialState,
  type ReaderSurfaceTier,
} from '../surfaces/ReaderReadingPanelPaint';

interface ReaderColorChannels {
  r: number;
  g: number;
  b: number;
  alpha: number;
}

interface ReaderIslandControlColors {
  surface: string;
  border: string;
  ink: string;
}

export interface ReaderIslandContrastPalette {
  shell: string;
  outline: string;
  fallbackOutlineWidth: number;
  nativeOutlineWidth: number;
  nativeShadow: boolean;
  card: string;
  cardBorder: string;
  emphasisCard: string;
  emphasisBorder: string;
  enabled: ReaderIslandControlColors;
  disabled: ReaderIslandControlColors;
  selected: ReaderIslandControlColors;
  stop: ReaderIslandControlColors;
  marked: ReaderIslandControlColors;
}

export interface ReaderIslandContrastCheck {
  id: string;
  actual: number;
  minimum: number;
  maximum?: number;
}

const READER_SURFACE_TIERS: ReaderSurfaceTier[] = ['chromeBar', 'controlPanel', 'modalSheet', 'innerCard'];
const READER_SURFACE_SCHEMES: string[] = ['day', 'night'];
const READER_SURFACE_MATERIALS: ReaderSurfaceMaterialState[] = ['frosted', 'solid'];
const READER_DIALOG_BACKDROP_MIN_CONTRAST = 1.01;
// Surface fills must stay clearly distinct from reading paper so a near-paper
// translucent fill (the #15 regression) cannot silently pass the guard again.
const READER_SURFACE_FILL_VS_PAPER_MIN_CONTRAST = 1.08;
// Nested card/content fills keep a measured step above their parent panel.
const READER_INNER_CARD_PANEL_SEPARATION_MIN_CONTRAST = 1.008;
const READER_CONTENT_SHEET_PANEL_SEPARATION_MIN_CONTRAST = 1.02;

function colorChannels(argb: string): ReaderColorChannels {
  const value = Number.parseInt(argb.slice(1), 16);
  return { r: (value >>> 16) & 255, g: (value >>> 8) & 255, b: value & 255, alpha: (value >>> 24) / 255 };
}

function linearChannel(channel: number): number {
  const srgb = channel / 255;
  return srgb <= 0.04045 ? srgb / 12.92 : Math.pow((srgb + 0.055) / 1.055, 2.4);
}

function luminance(color: ReaderColorChannels): number {
  return 0.2126 * linearChannel(color.r) + 0.7152 * linearChannel(color.g) + 0.0722 * linearChannel(color.b);
}

function contrast(foreground: ReaderColorChannels, background: ReaderColorChannels): number {
  const front = luminance(foreground);
  const back = luminance(background);
  return (Math.max(front, back) + 0.05) / (Math.min(front, back) + 0.05);
}

function composite(foreground: ReaderColorChannels, background: ReaderColorChannels): ReaderColorChannels {
  const alpha = foreground.alpha;
  return {
    r: foreground.r * alpha + background.r * (1 - alpha),
    g: foreground.g * alpha + background.g * (1 - alpha),
    b: foreground.b * alpha + background.b * (1 - alpha),
    alpha: 1,
  };
}

/** WCAG relative luminance and contrast after painting the foreground over the backing color. */
export function readerIslandContrastRatio(foreground: string, background: string): number {
  const backing = colorChannels(background);
  return contrast(composite(colorChannels(foreground), backing), backing);
}

function paintedSurface(spec: ReaderSurfaceLayerSpec, backing: ReaderColorChannels): ReaderColorChannels {
  return composite(colorChannels(spec.fill), backing);
}

function dialogBackdrop(scheme: string, paper: ReaderColorChannels,
  preferences: ReaderNavigationPreferences): ReaderColorChannels {
  const scrim = resolveReaderModalScrimSpec(preferences, scheme, readerAppColor('app.scrim.modal', scheme));
  return composite(colorChannels(scrim.scrimColor), paper);
}

export function evaluateReadingDialogBackdropContrast(appScheme: string, paperColor: string,
  preferences: ReaderNavigationPreferences = normalizeReaderNavigationPreferences(undefined)): ReaderIslandContrastCheck {
  const dialog = readerDialogSurfacePaint(appScheme);
  const backing = dialogBackdrop(dialog.scheme, colorChannels(paperColor), preferences);
  return {
    id: `live-dialog:${dialog.scheme}:fill-vs-backdrop`,
    actual: contrast(paintedSurface(dialog, backing), backing),
    minimum: READER_DIALOG_BACKDROP_MIN_CONTRAST,
  };
}

function checkSurfacePaint(checks: ReaderIslandContrastCheck[], spec: ReaderSurfaceLayerSpec,
  backing: ReaderColorChannels, id: string, fillColor: string = spec.fill): ReaderColorChannels {
  const sourceFill = colorChannels(fillColor);
  const fill = composite(sourceFill, backing);
  const edge = composite(colorChannels(spec.outline), fill);
  checks.push({ id: `${id}:outline-width`, actual: spec.outlineWidth, minimum: 1 });
  checks.push({ id: `${id}:fill-alpha`, actual: sourceFill.alpha, minimum: 0.75 });
  checks.push({ id: `${id}:outline-alpha`, actual: colorChannels(spec.outline).alpha, minimum: 0.18 });
  checks.push({
    id: `${id}:outline-vs-fill`,
    actual: spec.scheme === 'day' ? (luminance(fill) + 0.05) / (luminance(edge) + 0.05) : contrast(edge, fill),
    minimum: 1.02,
  });
  return fill;
}

/** Audit the active tier/material combinations and the frosted quick/full fill. */
export function evaluateReaderSurfaceMatrix(
  preferences: ReaderNavigationPreferences = normalizeReaderNavigationPreferences(undefined),
): ReaderIslandContrastCheck[] {
  const checks: ReaderIslandContrastCheck[] = [];
  for (const scheme of READER_SURFACE_SCHEMES) {
    const paper = colorChannels(readerAppColor('TOK_PAPER', scheme));
    for (const tier of READER_SURFACE_TIERS) {
      for (const material of READER_SURFACE_MATERIALS) {
        const spec = readerSurfaceLayerSpec(tier, scheme, material);
        const id = `surface:${tier}:${scheme}:${material}`;
        const panel = tier === 'innerCard' ? paintedSurface(readerSurfaceLayerSpec('controlPanel', scheme, material), paper) : undefined;
        const fill = checkSurfacePaint(checks, spec, panel ?? paper, id);
        checks.push({
          id: `${id}:fill-vs-paper`, actual: contrast(panel === undefined ? fill : paintedSurface(spec, paper), paper),
          minimum: READER_SURFACE_FILL_VS_PAPER_MIN_CONTRAST,
        });
        if (material === 'frosted') {
          checks.push({ id: `${id}:brightness`, actual: spec.blurBrightness, minimum: 0, maximum: 1 });
          checks.push({ id: `${id}:inactive-alpha`, actual: colorChannels(spec.inactiveColor).alpha, minimum: 1 });
        }
        if (panel !== undefined) {
          checks.push({ id: `${id}:panel-separation`, actual: contrast(fill, panel),
            minimum: READER_INNER_CARD_PANEL_SEPARATION_MIN_CONTRAST });
        }
      }
    }
    const dialog = readerDialogSurfacePaint(scheme);
    const dialogId = `surface:dialog:${scheme}:${dialog.material}`;
    const backing = dialogBackdrop(scheme, paper, preferences);
    const dialogFill = checkSurfacePaint(checks, dialog, backing, dialogId);
    checks.push({ id: `${dialogId}:fill-vs-backdrop`, actual: contrast(dialogFill, backing), minimum: READER_DIALOG_BACKDROP_MIN_CONTRAST });

    const contentId = `surface:contentSheet:${scheme}:frosted`;
    const panel = paintedSurface(readerSurfaceLayerSpec('controlPanel', scheme, 'frosted'), paper);
    const contentFill = checkSurfacePaint(checks, readerSurfaceLayerSpec('innerCard', scheme, 'frosted'), panel,
      contentId, readerFrostedContentSheetFill(scheme));
    checks.push({ id: `${contentId}:panel-separation`, actual: contrast(contentFill, panel),
      minimum: READER_CONTENT_SHEET_PANEL_SEPARATION_MIN_CONTRAST });
  }
  return checks;
}

function controlColors(scheme: string, enabled: boolean, tone: ReaderIslandControlTone = 'normal'):
  ReaderIslandControlColors {
  const paint = readerIslandControlPaint(enabled, tone);
  return {
    surface: readerAppColor(paint.surface, scheme), border: readerAppColor(paint.border, scheme),
    ink: readerAppColor(paint.ink, scheme),
  };
}

export function readerIslandContrastPalette(scheme: string): ReaderIslandContrastPalette {
  const fallback = readerReadingPanelPaint(scheme, false);
  const native = readerReadingPanelPaint(scheme, true);
  const card = readerIslandCardPaint(scheme, false);
  const emphasisCard = readerIslandCardPaint(scheme, true);
  return {
    shell: fallback.surface ?? '#00000000', outline: native.outline,
    fallbackOutlineWidth: fallback.outlineWidth, nativeOutlineWidth: native.outlineWidth, nativeShadow: native.nativeShadow,
    card: card.surface, cardBorder: card.border, emphasisCard: emphasisCard.surface, emphasisBorder: emphasisCard.border,
    enabled: controlColors(scheme, true), disabled: controlColors(scheme, false),
    selected: controlColors(scheme, true, 'selected'), stop: controlColors(scheme, true, 'stop'),
    marked: controlColors(scheme, true, 'marked'),
  };
}

export function evaluateReaderIslandContrast(palette: ReaderIslandContrastPalette,
  papers: ReaderThemeDefinition[] = READER_THEME_DEFINITIONS,
  preferences?: ReaderNavigationPreferences): ReaderIslandContrastCheck[] {
  const checks: ReaderIslandContrastCheck[] = evaluateReaderSurfaceMatrix(preferences);
  const ratio = (id: string, foreground: string, background: string, minimum: number): void => {
    checks.push({ id, actual: readerIslandContrastRatio(foreground, background), minimum });
  };
  const opaque = (id: string, color: string, minimum: number = 1): void => {
    checks.push({ id, actual: colorChannels(color).alpha, minimum });
  };
  const checkCard = (id: string, card: string): void => {
    const cardLuminance = luminance(colorChannels(card));
    if (id === 'regular') {
      checks.push({ id: `shell-to-card-luminance:${id}`,
        actual: Math.abs(cardLuminance - luminance(colorChannels(palette.shell))), minimum: 0.004 });
    }
    ratio(`shell-to-card:${id}`, card, palette.shell, 1.01);
    ratio(`card-to-enabled-border:${id}`, palette.enabled.border, card, 1.05);
  };
  const checkAction = (id: string, action: ReaderIslandControlColors): void => {
    opaque(`${id}-surface-opacity`, action.surface);
    ratio(`${id}-ink`, action.ink, action.surface, 4.5);
    ratio(`${id}-edge-on-card`, action.border, palette.card, 1.05);
    ratio(`${id}-edge-on-emphasis`, action.border, palette.emphasisCard, 1.05);
  };
  opaque('shell-opacity', palette.shell, 0.94);
  opaque('card-opacity', palette.card);
  opaque('emphasis-card-opacity', palette.emphasisCard);
  opaque('enabled-surface-opacity', palette.enabled.surface);
  opaque('disabled-surface-opacity', palette.disabled.surface);
  checks.push({ id: 'fallback-outline-width', actual: palette.fallbackOutlineWidth, minimum: 1 });
  checks.push({ id: 'native-outline-width', actual: palette.nativeOutlineWidth, minimum: 1 });
  checks.push({ id: 'native-edge-paint', actual: palette.nativeOutlineWidth > 0 || palette.nativeShadow ? 1 : 0, minimum: 1 });
  ratio('shell-outline', palette.outline, palette.shell, 1.05);
  ratio('card-border', palette.cardBorder, palette.card, 1.05);
  ratio('emphasis-card-border', palette.emphasisBorder, palette.emphasisCard, 1.05);
  const shellScheme = luminance(colorChannels(palette.shell)) < 0.5 ? 'night' : 'day';
  for (const paper of papers) {
    const minPaperContrast = paper.scheme === shellScheme ? 1.12 : 1.0;
    ratio(`paper-outline:${paper.id}:start`, palette.outline, paper.paperStart, minPaperContrast);
    ratio(`paper-outline:${paper.id}:end`, palette.outline, paper.paperEnd, minPaperContrast);
  }
  checkCard('regular', palette.card);
  checkCard('emphasis', palette.emphasisCard);
  checkAction('selected', palette.selected);
  checkAction('stop', palette.stop);
  checkAction('marked', palette.marked);
  ratio('enabled-border', palette.enabled.border, palette.enabled.surface, 1.05);
  ratio('enabled-ink', palette.enabled.ink, palette.enabled.surface, 4.5);
  ratio('disabled-border', palette.disabled.border, palette.disabled.surface, 1.02);
  ratio('disabled-ink', palette.disabled.ink, palette.disabled.surface, 4.5);
  ratio('enabled-vs-disabled-fill', palette.enabled.surface, palette.disabled.surface, 1.05);
  checks.push({
    id: 'enabled-vs-disabled-border',
    actual: 1 + Math.abs(colorChannels(palette.enabled.border).alpha - colorChannels(palette.disabled.border).alpha),
    minimum: 1.04,
  });
  ratio('enabled-vs-disabled-ink', palette.enabled.ink, palette.disabled.ink, 1.8);
  return checks;
}
