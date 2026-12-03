import { readerFrostedInnerSurfaceColor, readerFrostedPanelMaterial, readerFrostedSurfaceElevation, readerSurfaceElevation } from './ReaderSurfaceSpecs';
import { DIRECTORY_CHROME_VISUAL, mangaDirectoryColor } from '../foundation/ReaderDirectoryChromeVisual';
import { readerAppColor } from '../foundation/ReaderThemeRegistry';
import { readerWindowMetrics } from '../foundation/ReaderWindowEnvironment';
import { TOK_BORDER_W, TOK_RADIUS_XL } from '../foundation/ReaderTokens';
import type { ReaderRaisedShape } from '../layout/ReaderRaisedShape';
import type { ReaderSurfaceMaterialDecision } from '../../common/HarmonyCapabilityPolicy';
import { applyReaderImmersiveMaterial, isReaderFrostedInnerSurfaceActive, READER_NO_SHADOW, readerNativeSurfaceOutline } from './ReaderSurfaceMaterial';
import { readerIslandCardPaint, readerReadingPanelPaint } from './ReaderReadingPanelPaint';

export type ReaderPanelFrameId = 'reader' | 'reader-menu' | 'reader-card' | 'reader-full-card' | 'reader-soft-control' | 'floating-action-dock' |
  'reader-island-card' | 'reader-island-emphasis' |
  'reader-quick-fill' | 'reader-full-fill' | 'manga-toolbar' | 'manga-dock' |
  'manga-directory-sheet' | 'manga-directory-rail' | 'manga-chapter-end';

export type ReaderOuterShadowFrameId = 'manga-dock' | 'floating-action-dock' | 'manga-directory-sheet';

/** Resolve the outer container shadow so clipped frosted/solid inner nodes never host drop shadows. */
export function readerPanelOuterShadow(id: ReaderOuterShadowFrameId, scheme: string,
  material: ReaderSurfaceMaterialDecision | undefined, side: boolean = false): ShadowOptions {
  if (material?.native === true) {
    return READER_NO_SHADOW;
  }
  if (material?.frosted === true) {
    if (id === 'manga-dock') {
      return readerFrostedSurfaceElevation('sheet', scheme);
    }
    if (id === 'floating-action-dock') {
      return readerFrostedSurfaceElevation('raised', scheme);
    }
    return side ? {
      radius: 22 * readerWindowMetrics().densityPixels,
      color: scheme === 'night' ? '#66000000' : '#1F181A18',
      offsetX: -8 * readerWindowMetrics().densityPixels,
      offsetY: 0,
      type: ShadowType.COLOR,
      fill: false,
    } : readerFrostedSurfaceElevation('sheet', scheme);
  }
  if (id === 'manga-dock') {
    return readerSurfaceElevation('sheet', scheme);
  }
  if (id === 'floating-action-dock') {
    return readerSurfaceElevation('raised', scheme);
  }
  return side ? {
    radius: 32 * readerWindowMetrics().densityPixels,
    color: readerAppColor('app.shadow.sheet', scheme),
    offsetX: -14 * readerWindowMetrics().densityPixels,
    offsetY: 0,
  } : readerSurfaceElevation('sheet', scheme);
}

/** Resolve outer border radius matching the inner ReaderPanelFrame clipping geometry. */
export function readerPanelOuterRadius(id: ReaderOuterShadowFrameId, side: boolean = false,
  raisedShape?: ReaderRaisedShape): number | OutlineRadiuses {
  if (id === 'manga-dock') {
    return 24;
  }
  if (id === 'floating-action-dock') {
    return raisedShape?.radius ?? TOK_RADIUS_XL;
  }
  const radius = side ? 0 : DIRECTORY_CHROME_VISUAL.quickSheetRadius;
  return { topLeft: radius, topRight: radius, bottomLeft: 0, bottomRight: 0 };
}

/** Paint the host's frame in place. Measurement, positioning, input and animation
 * stay with the existing owner, so a morph keeps the same native actors. */
export class ReaderPanelFrame implements AttributeModifier<CommonAttribute> {
  private readonly id: ReaderPanelFrameId;
  private readonly scheme: string;
  private readonly side: boolean;
  private readonly raisedShape: ReaderRaisedShape | undefined;
  private readonly material: ReaderSurfaceMaterialDecision | undefined;
  private readonly frostedInner: boolean;
  constructor(id: ReaderPanelFrameId, scheme: string, side: boolean = false, raisedShape?: ReaderRaisedShape,
    material?: ReaderSurfaceMaterialDecision, frostedInner: boolean = isReaderFrostedInnerSurfaceActive()) {
    this.id = id;
    this.scheme = scheme;
    this.side = side;
    this.raisedShape = raisedShape;
    this.material = material;
    this.frostedInner = frostedInner;
  }

  applyNormalAttribute(instance: CommonAttribute): void {
    switch (this.id) {
      case 'floating-action-dock': {
        const borderColor = readerAppColor('app.navigation.floatingBorder', this.scheme);
        const radius = this.raisedShape?.radius ?? TOK_RADIUS_XL;
        this.applyMaterialPaint(instance, readerAppColor('app.surface.dock', this.scheme),
          { width: TOK_BORDER_W, color: borderColor }, readerNativeSurfaceOutline(this.scheme, radius));
        instance.borderRadius(radius).clip(true);
        return;
      }
      case 'reader': {
        const native = this.material?.native === true;
        const frosted = !native && this.material?.frosted === true;
        const paint = readerReadingPanelPaint(this.scheme, native || frosted);
        if (!native) applyReaderImmersiveMaterial(instance, this.material, true, true);
        instance.backgroundColor(paint.surface ?? Color.Transparent)
          .backgroundEffect(frosted ? readerFrostedPanelMaterial(this.scheme) : undefined)
          .borderRadius(TOK_RADIUS_XL);
        if (native) applyReaderImmersiveMaterial(instance, this.material, paint.nativeShadow, true);
        // Native material controls border and shadow on its node. The independent
        // outline keeps the shell edge across native/fallback policy switches.
        instance.outline({ width: paint.outlineWidth, color: paint.outline, radius: TOK_RADIUS_XL });
        return;
      }
      case 'reader-menu':
        if (this.material !== undefined) {
          this.applyMaterialPaint(instance, readerAppColor('TOK_READ_SURFACE', this.scheme),
            { width: TOK_BORDER_W, color: readerAppColor('TOK_LINE_STRONG', this.scheme) },
            readerNativeSurfaceOutline(this.scheme, 12));
          instance.borderRadius(12).clip(true);
          return;
        }
        instance.backgroundColor(this.frostedInner ?
          readerFrostedInnerSurfaceColor('sheetGroup', this.scheme) :
          readerAppColor('TOK_READ_SURFACE', this.scheme))
          .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE_STRONG', this.scheme) })
          .borderRadius(12);
        return;
      case 'reader-card':
      case 'reader-full-card':
        instance.backgroundColor(this.frostedInner ?
          readerFrostedInnerSurfaceColor('card', this.scheme) :
          readerAppColor('TOK_SURFACE_PANEL', this.scheme))
          .border(this.frostedInner ?
            { width: 0, color: Color.Transparent } :
            { width: TOK_BORDER_W,
              color: readerAppColor(this.id === 'reader-card' ? 'TOK_LINE_STRONG' : 'TOK_LINE', this.scheme) })
          .borderRadius(this.frostedInner ? 14 : (this.id === 'reader-card' ? 8 : 12));
        return;
      case 'reader-island-card':
      case 'reader-island-emphasis': {
        const emphasis = this.id === 'reader-island-emphasis';
        const paint = readerIslandCardPaint(this.scheme, emphasis);
        instance.backgroundColor(this.frostedInner ?
          readerFrostedInnerSurfaceColor(emphasis ? 'emphasis' : 'elevated', this.scheme) : paint.surface)
          .border({ width: TOK_BORDER_W,
            color: this.frostedInner ? readerAppColor('TOK_READ_STRIP_LINE', this.scheme) : paint.border })
          .borderRadius(14);
        return;
      }
      case 'reader-soft-control':
        instance.backgroundColor(this.frostedInner ?
          readerFrostedInnerSurfaceColor('soft', this.scheme) :
          readerAppColor('TOK_SURFACE_PANEL_SOFT', this.scheme))
          .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
          .borderRadius(8);
        return;
      case 'reader-quick-fill':
      case 'reader-full-fill':
        // Direct full-height and expanded quick sheets need a luminous frosted
        // paper backing card so dense lists stay legible above book text.
        instance.backgroundColor(this.frostedInner ?
          readerFrostedInnerSurfaceColor('contentSheet', this.scheme) :
          readerAppColor('TOK_SURFACE_PANEL', this.scheme))
          .borderRadius(this.id === 'reader-quick-fill' ? 8 : 12);
        return;
      default:
        this.applyMangaFrame(instance);
    }
  }

  private applyMaterialPaint(instance: CommonAttribute, background: ResourceColor, border: BorderOptions | undefined,
    outline: OutlineOptions): void {
    if (this.material?.native) {
      instance.backgroundEffect(undefined).backgroundColor(Color.Transparent);
      applyReaderImmersiveMaterial(instance, this.material, true, true);
      instance.outline(outline);
    } else if (this.material?.frosted) {
      applyReaderImmersiveMaterial(instance, this.material, true, true);
      instance.backgroundColor(Color.Transparent)
        .backgroundEffect(readerFrostedPanelMaterial(this.scheme))
        .border(border).shadow(READER_NO_SHADOW).outline(undefined);
    } else {
      applyReaderImmersiveMaterial(instance, this.material, true, true);
      instance.backgroundEffect(undefined)
        .backgroundColor(background).border(border).shadow(READER_NO_SHADOW).outline(undefined);
    }
  }

  private applyMangaFrame(instance: CommonAttribute): void {
    const surface = mangaDirectoryColor('surface', this.scheme);
    const line = mangaDirectoryColor('line', this.scheme);
    if (this.id === 'manga-directory-sheet') {
      const radius = this.side ? 0 : DIRECTORY_CHROME_VISUAL.quickSheetRadius;
      const corners: OutlineRadiuses = { topLeft: radius, topRight: radius, bottomLeft: 0, bottomRight: 0 };
      this.applyMaterialPaint(instance, surface, this.side ? { width: { left: 1 }, color: line } : undefined,
        readerNativeSurfaceOutline(this.scheme, corners, this.side ? 'left' : 'top'));
      instance.borderRadius(corners).clip(true);
      return;
    }
    if (this.id === 'manga-dock') {
      this.applyMaterialPaint(instance, surface, { width: TOK_BORDER_W, color: line },
        readerNativeSurfaceOutline(this.scheme, 24));
      instance.borderRadius(24).clip(true);
      return;
    }
    instance.backgroundColor(surface);
    if (this.id === 'manga-directory-rail') {
      instance.border({ width: { right: 1 }, color: line });
      return;
    }
    instance.border({ width: TOK_BORDER_W, color: line });
    if (this.id === 'manga-chapter-end') {
      instance.borderRadius(20).shadow(readerSurfaceElevation('popover', this.scheme));
    } else if (this.id === 'manga-toolbar') {
      instance.borderRadius(DIRECTORY_CHROME_VISUAL.headerRadius).clip(false)
        .shadow(readerSurfaceElevation('floating', this.scheme));
    }
  }
}
