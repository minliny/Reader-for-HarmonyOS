import type {
  ReaderCustomSurfacePaint,
  ReaderNavigationPreferences,
  ReaderSurfaceMaterialRole,
} from '../../common/HarmonyCapabilityPolicy';
import { readerFrostedSheetMaterial, readerFrostedSurfaceElevation,
  readerSurfaceElevation, readerSurfaceLayerSpec, READER_EFFECT_SYS_OPTIONS, resolveDrawerSpec } from './ReaderSurfaceSpecs';
import { ReaderInsetsVp } from '../foundation/ReaderWindowMetrics';
import { READER_LAYOUT_DEBUG_BUILD, READER_LAYOUT_SURFACE_HINT, ReaderLayoutOverlayRoot,
  newReaderLayoutModalId } from '../foundation/ReaderLayoutInvariantSignals';
import { readerBeginTransition, readerTransitionsEnabled } from '../foundation/ReaderTransitionSignals';
import type { LayoutInvariantSurfaceHint } from '../layout/LayoutInvariantTypes';
import type { ReaderTransitionAxis } from '../layout/TransitionInvariantEvaluator';
import { defaultNavigationPreferences, isReaderFrostedInnerSurfaceActive, readerCustomSurfacePaint,
  READER_NO_SHADOW } from './ReaderSurfaceMaterial';

export type ReaderBoundedSurfaceId = 'source-switch-drawer' | 'reader-replace-editor' |
  'bookshelf-book-action' | 'search-result-filter' | 'search-task-status' | 'download-sheet';

/** Bounded existing modal/popup frames only. Width/height are the original
 * owner's measured viewport geometry; visual choices are finite spec IDs.
 * The native/content-cover host, tasks and lifecycle stay with the caller. */
/** Finite spec adapter shared by both column and fixed-position stack
 * roots. Geometry inputs belong to bounded modal owners. */
export class ReaderBoundedFrameModifier implements AttributeModifier<CommonAttribute> {
  private readonly id: ReaderBoundedSurfaceId;
  private readonly width: number | string;
  private readonly height: number;
  private readonly scheme: string;
  private readonly placement: 'bottom' | 'side';
  private readonly maxHeight: number;
  private readonly material: ReaderCustomSurfacePaint | undefined;
  constructor(id: ReaderBoundedSurfaceId, width: number | string, height: number, scheme: string,
    placement: 'bottom' | 'side' = 'bottom', maxHeight: number = 0,
    material?: ReaderCustomSurfacePaint) {
    this.id = id; this.width = width; this.height = height; this.scheme = scheme;
    this.placement = placement; this.maxHeight = maxHeight;
    this.material = material;
  }
  applyNormalAttribute(instance: CommonAttribute): void {
    const maxHeight = this.maxHeight > 0 ? this.maxHeight : '100%';
    const height = this.height > 0 ? this.height : undefined;
    if (this.id === 'source-switch-drawer') {
      const spec = resolveDrawerSpec(this.id);
      const side = this.placement === 'side';
      const frosted = this.material?.frosted === true;
      const surface = readerSurfaceLayerSpec('modalSheet', this.scheme, frosted ? 'frosted' : 'solid');
      const corners: OutlineRadiuses = side ? { topLeft: 22, bottomLeft: 22, topRight: 0, bottomRight: 0 } :
        { topLeft: spec.cornerRadius, topRight: spec.cornerRadius };
      instance.width(this.width).height(height).constraintSize({ maxWidth: '100%', maxHeight });
      instance.backgroundColor(frosted ? Color.Transparent : surface.fill)
        .backgroundEffect(frosted ? readerFrostedSheetMaterial(this.scheme) : undefined, READER_EFFECT_SYS_OPTIONS)
        .border({ width: side ? { left: surface.outlineWidth } : { top: surface.outlineWidth }, color: surface.outline })
        .shadow(READER_NO_SHADOW);
      instance.borderRadius(corners).clip(true);
      return;
    }
    if (this.id === 'reader-replace-editor') {
      const frosted = this.material?.frosted ?? isReaderFrostedInnerSurfaceActive();
      const surface = readerSurfaceLayerSpec('innerCard', this.scheme, frosted ? 'frosted' : 'solid');
      instance.width(this.width).height(height).constraintSize({ maxWidth: '100%', maxHeight }).padding(12)
        .backgroundColor(surface.fill)
        .border({ width: surface.outlineWidth, color: surface.outline })
        .borderRadius(12)
        .clip(true);
      return;
    }
    if (this.id === 'bookshelf-book-action' || this.id === 'search-result-filter' ||
      this.id === 'search-task-status' || this.id === 'download-sheet') {
      instance.width('100%');
    }
  }
}

@Component
export struct ReaderBoundedSurface {
  @StorageProp('readerWindowMetricsRevision') private metricsRevision: number = 0;
  @StorageProp('readerAppScheme') private appThemeScheme: string = 'day';
  @StorageProp('readerNavigationAppearancePreferences') private appearancePreferences: ReaderNavigationPreferences =
    defaultNavigationPreferences();
  @Prop specId: ReaderBoundedSurfaceId = 'bookshelf-book-action';
  @Prop surfaceWidth: number | string = 300;
  @Prop surfaceHeight: number = 385;
  @Prop maxSurfaceHeight: number = 0;
  @Prop placement: 'bottom' | 'side' = 'bottom';
  @Prop scheme: 'auto' | 'day' | 'night' = 'auto';
  @Prop safeInsets: ReaderInsetsVp = new ReaderInsetsVp(0, 0, 0, 0);
  @Prop auditMountedRoot: boolean = false;
  @BuilderParam header: () => void = this.emptySlot;
  @BuilderParam body: () => void = this.emptySlot;
  @BuilderParam actions: () => void = this.emptySlot;
  private readonly transitionId: number = READER_LAYOUT_DEBUG_BUILD ? newReaderLayoutModalId() : 0;
  private layoutOverlay: ReaderLayoutOverlayRoot | undefined = undefined;

  @Builder private emptySlot() {}

  private boundedNativeId(): string { return `reader-transition-bounded:${this.transitionId}`; }

  private transitionNativeId(): string | undefined {
    if (!readerTransitionsEnabled()) return undefined;
    return this.boundedNativeId();
  }

  private observeMount(): void {
    if (this.auditMountedRoot && READER_LAYOUT_DEBUG_BUILD) {
      if (this.layoutOverlay === undefined) this.layoutOverlay = ReaderLayoutOverlayRoot.diagnostic('bounded-surface');
      this.layoutOverlay?.mount(this.getUIContext(), this.boundedNativeId());
    }
    const id = this.transitionNativeId();
    if (id === undefined) return;
    const drawer = this.specId === 'source-switch-drawer';
    const axis: ReaderTransitionAxis = drawer ? this.placement === 'side' ? 'x' : 'y' : 'none';
    readerBeginTransition({ kind: 'surface', action: 'mount', subject: this.specId, scope: id, nodes: [id], axis });
  }

  private layoutAuditHint(): LayoutInvariantSurfaceHint | undefined {
    if (!READER_LAYOUT_DEBUG_BUILD) return undefined;
    if (this.specId === 'source-switch-drawer') return {
      placement: this.placement === 'side' ? 'side-end' : 'bottom-center', dialog: true, windowEdge: true,
    };
    return undefined;
  }

  build() {
    if (this.specId === 'bookshelf-book-action' || this.specId === 'search-result-filter' ||
      this.specId === 'search-task-status' || this.specId === 'download-sheet') {
      Column({ space: 0 }) { this.header(); this.body(); this.actions(); }.alignItems(HorizontalAlign.Start)
        .attributeModifier(this.frameModifier()).id(this.transitionNativeId()).onAppear((): void => this.observeMount());
    } else if (this.outerShadow() !== undefined) {
      Stack({ alignContent: Alignment.TopStart }) {
        Column({ space: this.specId === 'reader-replace-editor' ? 8 : 0 }) { this.header(); this.body(); this.actions(); }
          .attributeModifier(this.frameModifier());
      }
      .borderRadius(this.outerCorners())
      .shadow(this.outerShadow())
      .clip(false)
      .id(this.auditMountedRoot && READER_LAYOUT_DEBUG_BUILD ? this.boundedNativeId() : this.transitionNativeId())
      .customProperty(READER_LAYOUT_SURFACE_HINT, this.layoutAuditHint())
      .onAppear((): void => this.observeMount())
      .onDisAppear((): void => this.layoutOverlay?.unmount());
    } else {
      Column({ space: this.specId === 'reader-replace-editor' ? 8 : 0 }) { this.header(); this.body(); this.actions(); }
        .attributeModifier(this.frameModifier())
        .id(this.auditMountedRoot && READER_LAYOUT_DEBUG_BUILD ? this.boundedNativeId() : this.transitionNativeId())
        .customProperty(READER_LAYOUT_SURFACE_HINT, this.layoutAuditHint())
        .onAppear((): void => this.observeMount())
        .onDisAppear((): void => this.layoutOverlay?.unmount());
    }
  }

  private effectiveScheme(): string {
    return this.scheme === 'auto' ? this.appThemeScheme : this.scheme;
  }

  private materialRole(): ReaderSurfaceMaterialRole | undefined {
    return this.specId === 'source-switch-drawer' ? 'modalSheet' : undefined;
  }

  private surfaceMaterial(): ReaderCustomSurfacePaint | undefined {
    const role = this.materialRole();
    return role === undefined ? undefined : readerCustomSurfacePaint(role, this.appearancePreferences);
  }

  private outerShadow(): ShadowOptions | undefined {
    void this.metricsRevision;
    if (this.specId !== 'source-switch-drawer') return undefined;
    const material = this.surfaceMaterial();
    const scheme = this.effectiveScheme();
    if (material?.frosted === true) {
      return readerFrostedSurfaceElevation('sheet', scheme);
    }
    return readerSurfaceElevation('sheet', scheme);
  }

  private outerCorners(): number | OutlineRadiuses {
    if (this.specId === 'source-switch-drawer') {
      const spec = resolveDrawerSpec(this.specId);
      const side = this.placement === 'side';
      return side ? { topLeft: 22, bottomLeft: 22, topRight: 0, bottomRight: 0 } :
        { topLeft: spec.cornerRadius, topRight: spec.cornerRadius };
    }
    return 0;
  }

  private frameModifier(): AttributeModifier<CommonAttribute> {
    return new ReaderBoundedFrameModifier(this.specId, this.surfaceWidth, this.surfaceHeight,
      this.effectiveScheme(), this.placement, this.maxSurfaceHeight, this.surfaceMaterial());
  }
}
