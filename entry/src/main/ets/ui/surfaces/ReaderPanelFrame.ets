import {
  READER_EFFECT_SYS_OPTIONS,
  readerFrostedInnerSurfaceColor,
  readerSurfaceLayerEffect,
  readerSurfaceLayerSpec,
} from './ReaderSurfaceSpecs';
import { readerAppColor } from '../foundation/ReaderThemeRegistry';
import { TOK_BORDER_W } from '../foundation/ReaderTokens';
import { resolveReaderCapsuleRadius, type ReaderRaisedShape } from '../layout/ReaderRaisedShape';
import type { ReaderCustomSurfacePaint } from '../../common/HarmonyCapabilityPolicy';
import { isReaderFrostedInnerSurfaceActive, READER_NO_SHADOW } from './ReaderSurfaceMaterial';

export type ReaderPanelFrameId =
  'reader-card' | 'floating-action-capsule' | 'reader-quick-fill' | 'reader-full-fill';

/** Paint the host's frame in place. Measurement, positioning, input and
 * animation stay with the existing owner, so a morph keeps the same native
 * actors. */
export class ReaderPanelFrame implements AttributeModifier<CommonAttribute> {
  private readonly id: ReaderPanelFrameId;
  private readonly scheme: string;
  private readonly raisedShape: ReaderRaisedShape | undefined;
  private readonly material: ReaderCustomSurfacePaint | undefined;
  private readonly frostedInner: boolean;

  constructor(id: ReaderPanelFrameId, scheme: string, _side: boolean = false, raisedShape?: ReaderRaisedShape,
    material?: ReaderCustomSurfacePaint, frostedInner: boolean = isReaderFrostedInnerSurfaceActive()) {
    this.id = id;
    this.scheme = scheme;
    this.raisedShape = raisedShape;
    this.material = material;
    this.frostedInner = frostedInner;
  }

  applyNormalAttribute(instance: CommonAttribute): void {
    instance.shadow(READER_NO_SHADOW);
    if (this.id === 'floating-action-capsule') {
      const spec = readerSurfaceLayerSpec('innerCard', this.scheme, this.material?.frosted === true ? 'frosted' : 'solid');
      this.applyMaterialPaint(instance, spec.inactiveColor, { width: spec.outlineWidth, color: spec.outline });
      instance.borderRadius(resolveReaderCapsuleRadius(this.raisedShape)).clip(true);
      return;
    }
    const inner = readerSurfaceLayerSpec('innerCard', this.scheme, this.frostedInner ? 'frosted' : 'solid');
    if (this.id === 'reader-card') {
      instance.backgroundColor(inner.fill)
        .border({ width: TOK_BORDER_W, color: inner.outline })
        .borderRadius(14)
        .clip(true);
      return;
    }
    instance.backgroundColor(this.frostedInner ?
      readerFrostedInnerSurfaceColor('contentSheet', this.scheme) :
      inner.fill)
      .border({ width: TOK_BORDER_W, color: inner.outline })
      .borderRadius(this.id === 'reader-quick-fill' ? 8 : 12)
      .clip(true);
  }

  private applyMaterialPaint(instance: CommonAttribute, background: ResourceColor,
    border: BorderOptions | undefined): void {
    if (this.material?.frosted) {
      instance.backgroundColor(Color.Transparent)
        .backgroundEffect(readerSurfaceLayerEffect('innerCard', this.scheme), READER_EFFECT_SYS_OPTIONS)
        .border(border).outline(undefined);
    } else {
      instance.backgroundEffect(undefined)
        .backgroundColor(background).border(border).outline(undefined);
    }
  }
}
