import type {
  ReaderNavigationPreferences,
  ReaderSurfaceMaterialDecision,
  ReaderSurfaceMaterialRole,
} from '../../common/HarmonyCapabilityPolicy';
import { readerAppColor } from '../foundation/ReaderThemeRegistry';
import { READER_GLASS_BLUR_VP, readerFrostedInnerSurfaceColor, readerFrostedPanelMaterial,
  readerFrostedSheetBorder, readerFrostedSheetMaterial, readerFrostedSurfaceElevation, readerSurfaceElevation,
  resolvePopupSpec, resolveDialogSpec, resolveDrawerSpec, resolveSheetSpec,
  type SheetSpecId } from './ReaderSurfaceSpecs';
import { ReaderInsetsVp } from '../foundation/ReaderWindowMetrics';
import { readerWindowMetrics } from '../foundation/ReaderWindowEnvironment';
import { READER_LAYOUT_DEBUG_BUILD, READER_LAYOUT_SURFACE_HINT, ReaderLayoutOverlayRoot,
  newReaderLayoutModalId } from '../foundation/ReaderLayoutInvariantSignals';
import { readerBeginTransition, readerTransitionsEnabled } from '../foundation/ReaderTransitionSignals';
import type { LayoutInvariantSurfaceHint } from '../layout/LayoutInvariantNativeAudit';
import type { ReaderTransitionAxis } from '../layout/TransitionInvariantEvaluator';
import { applyReaderImmersiveMaterial, defaultNavigationPreferences, isReaderFrostedInnerSurfaceActive, readerNativeSurfaceOutline, readerSurfaceMaterialDecision,
  READER_NO_SHADOW } from './ReaderSurfaceMaterial';

export type ReaderBoundedSurfaceId = 'source-switch-window' | 'source-switch-drawer' | 'reader-action-sheet' | 'tts-config-manager' | 'tts-config-picker' | SheetSpecId | 'local-import-selection' | 'local-import-progress' | 'local-import-result-content' | 'reader-replace-editor';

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
  private readonly insets: ReaderInsetsVp;
  private readonly material: ReaderSurfaceMaterialDecision | undefined;
  constructor(id: ReaderBoundedSurfaceId, width: number | string, height: number, scheme: string,
    placement: 'bottom' | 'side' = 'bottom', maxHeight: number = 0,
    insets: ReaderInsetsVp = new ReaderInsetsVp(0, 0, 0, 0), material?: ReaderSurfaceMaterialDecision) {
    this.id = id; this.width = width; this.height = height; this.scheme = scheme;
    this.placement = placement; this.maxHeight = maxHeight; this.insets = insets;
    this.material = material;
  }
  applyNormalAttribute(instance: CommonAttribute): void {
    const maxHeight = this.maxHeight > 0 ? this.maxHeight : '100%';
    const height = this.height > 0 ? this.height : undefined;
    if (this.id === 'source-switch-drawer') {
      const spec = resolveDrawerSpec(this.id);
      const side = this.placement === 'side';
      const corners: OutlineRadiuses = side ? { topLeft: 22, bottomLeft: 22, topRight: 0, bottomRight: 0 } :
        { topLeft: spec.cornerRadius, topRight: spec.cornerRadius };
      instance.width(this.width).height(height).constraintSize({ maxWidth: '100%', maxHeight });
      this.applyMaterialFrame(instance, readerFrostedPanelMaterial(this.scheme),
        { width: side ? { left: 1 } : { top: 1 }, color: readerAppColor(spec.lineRole, this.scheme) },
        readerNativeSurfaceOutline(this.scheme, corners, side ? 'left' : 'top'));
      instance.borderRadius(corners).clip(true);
      return;
    }
    if (this.id === 'reader-action-sheet') {
      const spec = resolveDrawerSpec(this.id); const side = this.placement === 'side';
      const paddingTop = this.maxHeight > 0 ? Math.min(this.insets.top, this.maxHeight) : this.insets.top;
      const paddingBottom = this.maxHeight > 0 ? Math.min(this.insets.bottom, this.maxHeight - paddingTop) : this.insets.bottom;
      const insetHeight = paddingTop + paddingBottom;
      const minimumHeight = this.maxHeight > 0 ? Math.min(this.maxHeight, spec.minimumContentHeight + insetHeight) : insetHeight;
      const corners: OutlineRadiuses = { topLeft: side ? 0 : spec.cornerRadius, topRight: side ? 0 : spec.cornerRadius,
        bottomLeft: 0, bottomRight: 0 };
      instance.width(this.width).height(side ? height : undefined)
        .constraintSize({ maxWidth: '100%', minHeight: side ? 0 : minimumHeight, maxHeight })
        .padding({ left: this.insets.left, right: this.insets.right, top: paddingTop, bottom: paddingBottom });
      this.applyMaterialFrame(instance, readerFrostedPanelMaterial(this.scheme),
        side ? { width: { left: 1 }, color: readerAppColor(spec.lineRole, this.scheme) } : undefined,
        readerNativeSurfaceOutline(this.scheme, corners, side ? 'left' : 'top'));
      instance.borderRadius(corners)
        .hitTestBehavior(HitTestMode.Default).clip(true);
      return;
    }
    if (this.id === 'download-sheet') {
      const spec = resolveSheetSpec('download-sheet');
      const frosted = this.material?.native !== true && this.material?.frosted === true;
      const corners: OutlineRadiuses = { topLeft: spec.borderRadius, topRight: spec.borderRadius };
      instance.width(this.width).constraintSize({ maxWidth: spec.maxWidth, maxHeight });
      this.applyMaterialFrame(instance, readerFrostedSheetMaterial(this.scheme),
        { width: { top: spec.hostBorderWidth },
          color: frosted ? readerFrostedSheetBorder(this.scheme) : readerAppColor(spec.hostBorderRole, this.scheme) },
        readerNativeSurfaceOutline(this.scheme, corners, 'top'),
        readerAppColor(spec.hostBackgroundRole, this.scheme));
      instance.borderRadius(corners).hitTestBehavior(HitTestMode.Default).clip(true);
      return;
    }
    if (this.id === 'source-switch-window') {
      const spec = resolvePopupSpec(this.id);
      instance.width(this.width).height(height).constraintSize({ maxWidth: '100%', maxHeight });
      this.applyMaterialFrame(instance, readerFrostedPanelMaterial(this.scheme, READER_GLASS_BLUR_VP),
        { width: spec.borderWidth, color: readerAppColor(spec.surfaceBorderRole, this.scheme) },
        readerNativeSurfaceOutline(this.scheme, spec.borderRadius));
      instance.borderRadius(spec.borderRadius).clip(true);
      return;
    }
    if (this.id === 'local-import-selection' || this.id === 'local-import-progress' || this.id === 'local-import-result-content') {
      const spec = resolveDialogSpec('local-import');
      instance.width(this.width).height(height).constraintSize({ maxWidth: '100%', maxHeight });
      if (this.id !== 'local-import-result-content') instance.backgroundColor(readerAppColor(spec.backgroundRole, this.scheme))
        .border({ width: 1, color: readerAppColor('TOK_LINE', this.scheme) })
        .borderRadius(spec.borderRadius).shadow(readerSurfaceElevation('dialog', this.scheme));
      return;
    }
    if (this.id === 'reader-replace-editor') {
      const replaceBackground = this.material?.frosted || (this.material === undefined && isReaderFrostedInnerSurfaceActive()) ?
        readerFrostedInnerSurfaceColor('card', this.scheme) :
        readerAppColor('TOK_SURFACE_SOLID', this.scheme);
      instance.width(this.width).height(height).constraintSize({ maxWidth: '100%', maxHeight }).padding(12)
        .backgroundColor(replaceBackground).borderRadius(12);
      return;
    }
    if (this.id === 'bookshelf-book-action' || this.id === 'search-result-filter' ||
      this.id === 'search-task-status' || this.id === 'source-v9-check') {
      // ReaderBottomSheet owns the frame and merged bottom padding (max(spec.contentBottom, bottomSafeInset)).
      instance.width('100%');
      return;
    }
    const spec = resolvePopupSpec(this.id === 'tts-config-picker' ? 'tts-config-picker' : 'tts-config-manager');
    const radius = spec.borderRadius;
    instance.width(this.width).height(height).constraintSize({ maxWidth: '100%', maxHeight });
    this.applyMaterialFrame(instance,
      this.id === 'tts-config-picker' ? readerFrostedPanelMaterial(this.scheme, READER_GLASS_BLUR_VP) :
        readerFrostedPanelMaterial(this.scheme),
      { width: spec.borderWidth, color: readerAppColor(spec.surfaceBorderRole, this.scheme) },
      readerNativeSurfaceOutline(this.scheme, radius),
      readerAppColor(spec.surfaceBackgroundRole, this.scheme));
    instance.borderRadius(radius).clip(true);
  }

  private applyMaterialFrame(instance: CommonAttribute, background: BackgroundEffectOptions,
    border: BorderOptions | undefined, outline: OutlineOptions, solidBackground?: string): void {
    const native = this.material?.native === true;
    const frosted = !native && this.material?.frosted === true;
    instance.backgroundColor(native || frosted ? Color.Transparent : (solidBackground ?? readerAppColor('TOK_SURFACE_SOLID', this.scheme)))
      .backgroundEffect(frosted ? background : undefined)
      .border(native ? { width: 0, color: Color.Transparent } : border)
      .shadow(READER_NO_SHADOW);
    applyReaderImmersiveMaterial(instance, this.material);
    instance.outline(native ? outline : undefined);
  }
}

@Component
export struct ReaderBoundedSurface {
  @StorageProp('readerAppScheme') private appThemeScheme: string = 'day';
  @StorageProp('readerSystemScheme') private systemScheme: string = 'day';
  @StorageProp('readerNavigationAppearancePreferences') private appearancePreferences: ReaderNavigationPreferences =
    defaultNavigationPreferences();
  @Prop specId: ReaderBoundedSurfaceId = 'source-switch-window';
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
    if (!readerTransitionsEnabled() || this.specId === 'tts-config-picker' || this.specId === 'tts-config-manager') return undefined;
    return this.boundedNativeId();
  }

  private observeMount(): void {
    if (this.auditMountedRoot && READER_LAYOUT_DEBUG_BUILD) {
      if (this.layoutOverlay === undefined) this.layoutOverlay = ReaderLayoutOverlayRoot.diagnostic('bounded-surface');
      this.layoutOverlay?.mount(this.getUIContext(), this.boundedNativeId());
    }
    const id = this.transitionNativeId();
    if (id === undefined) return;
    const drawer = this.specId === 'source-switch-drawer' || this.specId === 'reader-action-sheet';
    const axis: ReaderTransitionAxis = drawer ? this.placement === 'side' ? 'x' : 'y' : 'none';
    readerBeginTransition({ kind: 'surface', action: 'mount', subject: this.specId, scope: id, nodes: [id], axis,
      layoutBounds: this.specId === 'local-import-selection' || this.specId === 'local-import-progress' });
  }

  private layoutAuditHint(): LayoutInvariantSurfaceHint | undefined {
    if (!READER_LAYOUT_DEBUG_BUILD) return undefined;
    if (this.specId === 'local-import-selection') return { placement: 'center', dialog: true, contentMeasured: true };
    if (this.specId === 'source-switch-drawer') return {
      placement: this.placement === 'side' ? 'side-end' : 'bottom-center', dialog: true, windowEdge: true,
    };
    return undefined;
  }

  build() {
    if (this.specId === 'bookshelf-book-action' || this.specId === 'search-result-filter' || this.specId === 'search-task-status') {
      Column({ space: 0 }) { this.header(); this.body(); this.actions(); }.alignItems(HorizontalAlign.Start)
        .attributeModifier(this.frameModifier()).id(this.transitionNativeId()).onAppear((): void => this.observeMount());
    } else if (this.specId === 'local-import-progress') {
      Stack({ alignContent: Alignment.Center }) { this.header(); this.body(); this.actions(); }
        .attributeModifier(this.frameModifier()).id(this.transitionNativeId()).onAppear((): void => this.observeMount());
    } else if (this.specId === 'local-import-result-content') {
      Column() { this.header(); this.body(); this.actions(); }.alignItems(HorizontalAlign.Start)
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
    if (this.specId === 'source-switch-window' || this.specId === 'tts-config-picker') return 'popoverMenu';
    if (this.specId === 'source-switch-drawer' || this.specId === 'reader-action-sheet' ||
      this.specId === 'download-sheet' || this.specId === 'tts-config-manager') return 'modalSheet';
    return undefined;
  }

  private surfaceMaterial(): ReaderSurfaceMaterialDecision | undefined {
    const role = this.materialRole();
    return role === undefined ? undefined :
      readerSurfaceMaterialDecision(role, this.appearancePreferences, this.effectiveScheme(), this.systemScheme);
  }

  private outerShadow(): ShadowOptions | undefined {
    if (this.specId !== 'source-switch-drawer' && this.specId !== 'download-sheet' &&
      this.specId !== 'tts-config-picker' && this.specId !== 'tts-config-manager') {
      return undefined;
    }
    const material = this.surfaceMaterial();
    if (material?.native === true) {
      return READER_NO_SHADOW;
    }
    const scheme = this.effectiveScheme();
    if (material?.frosted === true) {
      return readerFrostedSurfaceElevation(
        this.specId === 'source-switch-drawer' || this.specId === 'download-sheet' ? 'sheet' : 'popover',
        scheme,
      );
    }
    if (this.specId === 'source-switch-drawer') {
      return readerSurfaceElevation('sheet', scheme);
    }
    if (this.specId === 'download-sheet') {
      return readerSurfaceElevation(resolveSheetSpec('download-sheet').hostElevation, scheme);
    }
    const spec = resolvePopupSpec(this.specId === 'tts-config-picker' ? 'tts-config-picker' : 'tts-config-manager');
    const density = readerWindowMetrics().densityPixels;
    return {
      radius: spec.shadowRadius * density,
      color: readerAppColor(spec.surfaceShadowRole, scheme),
      offsetY: spec.shadowOffsetY * density,
      type: ShadowType.COLOR,
      fill: false,
    };
  }

  private outerCorners(): number | OutlineRadiuses {
    if (this.specId === 'source-switch-drawer') {
      const spec = resolveDrawerSpec(this.specId);
      const side = this.placement === 'side';
      return side ? { topLeft: 22, bottomLeft: 22, topRight: 0, bottomRight: 0 } :
        { topLeft: spec.cornerRadius, topRight: spec.cornerRadius };
    }
    if (this.specId === 'download-sheet') {
      const spec = resolveSheetSpec('download-sheet');
      return { topLeft: spec.borderRadius, topRight: spec.borderRadius };
    }
    const spec = resolvePopupSpec(this.specId === 'tts-config-picker' ? 'tts-config-picker' : 'tts-config-manager');
    return spec.borderRadius;
  }

  private frameModifier(): AttributeModifier<CommonAttribute> {
    return new ReaderBoundedFrameModifier(this.specId, this.surfaceWidth, this.surfaceHeight,
      this.effectiveScheme(), this.placement, this.maxSurfaceHeight, this.safeInsets, this.surfaceMaterial());
  }
}
