import type { UIContext } from '@ohos.arkui.UIContext';
import type { FrameNode } from '@ohos.arkui.node';
import { text as graphicsText } from '@kit.ArkGraphics2D';
import type { ReaderNavigationPreferences } from '../../common/HarmonyCapabilityPolicy';
import { readerOverlayViewport } from '../../ui/layout/ReaderOverlayGeometry';
import { READER_THEME_DEFINITIONS, type ReaderThemeDefinition } from '../../ui/foundation/ReaderThemeRegistry';
import { readerInteractiveSafeBottom, readerStableInteractiveSafeTop, readerStableInteractiveSafeBottom, type ReaderWindowMetricsSnapshot }
  from '../../ui/foundation/ReaderWindowMetrics';
import type { LayoutInvariantNode, LayoutInvariantRect, LayoutInvariantTag } from '../../ui/layout/LayoutInvariantEvaluator';
import type { LayoutAuditPlacement, LayoutInvariantSurfaceHint } from '../../ui/layout/LayoutInvariantTypes';
import { READER_LAYOUT_CLOSE_CONTROL, READER_LAYOUT_FOOTER, READER_LAYOUT_INPUT_SUBTREE_BLOCKED, READER_LAYOUT_NATIVE_MATERIAL,
  READER_LAYOUT_READING_PAPER, READER_LAYOUT_ROTATION_ENVELOPE, READER_LAYOUT_SURFACE_HINT }
  from '../../ui/foundation/ReaderLayoutInvariantSignals';
import { inspectReaderNativeMaterialPaint, type ReaderNativeMaterialAttributes } from '../../ui/layout/ReaderNativeMaterialPaint';
import { evaluateReaderIslandContrast, evaluateReadingDialogBackdropContrast, readerIslandContrastPalette }
  from '../../ui/layout/ReaderIslandContrastEvaluator';
import { measureMountedTextEvidence, measuredTextReflowClips, READER_LAYOUT_IMPORT_HINT_TEXT_ID,
  READER_LAYOUT_IMPORT_LABEL_TEXT_ID, READER_LAYOUT_MOUNTED_TEXT_CONTROLLER,
  type LayoutAuditClose, type LayoutAuditHitTest, type LayoutInvariantDensityAudit,
  type LayoutInvariantFeatureAssertion, type LayoutInvariantMountedTextDiagnostics, type LayoutInvariantMountedTextEvidence,
  type LayoutInvariantMountedTextStyle, type LayoutInvariantNativeNode, type LayoutInvariantNativeSample,
  type LayoutInvariantSurfaceAudit, type LayoutInvariantTextLineRange, type LayoutInvariantTextReflow }
  from './LayoutInvariantNativeAudit';
import { readerNativeTextSliceAudit } from '../../ui/layout/ReaderNativeTextSliceAudit';

interface ReaderNativeInspectorAttributes extends ReaderNativeMaterialAttributes, LayoutInvariantMountedTextStyle {
  enabled?: boolean | string;
  clickable?: boolean | string;
  hitTestBehavior?: number | string;
  backgroundColor?: string;
  linearGradient?: string | Object;
  accessibilityText?: string;
  content?: string;
  textOverflow?: string;
  zIndex?: number | string;
}

interface ReaderNativeInspectorNode {
  $ID?: number;
  $attrs?: ReaderNativeInspectorAttributes;
}

export interface ReaderNativeLayoutParent {
  key: string;
  type: string;
  bounds?: LayoutInvariantRect;
  scrollClip: boolean;
  suppressInput: boolean;
  inputSubtreeDisabled: boolean;
  insideDock: boolean;
  insideSystemTabs?: boolean;
}

interface ReaderNativeSurfaceSpec {
  id: string;
  close: 'close-action' | 'native-dismiss';
  placement?: LayoutAuditPlacement;
  anchorId?: string;
  contentId?: string;
  windowEdge?: boolean;
}

const INTERACTIVE_TYPES: string[] = ['Button', 'TextInput', 'TextArea', 'Toggle', 'CheckBox', 'Checkbox', 'Radio',
  'Slider', 'Select', 'MenuItem', 'TextPicker', 'DatePicker', 'TimePicker', 'Search', 'Stepper', 'Rating'];
const PAINT_LEAF_TYPES: string[] = ['Canvas', 'Rect', 'Shape', 'Path', 'Circle', 'Line', 'Ellipse'];
const ADDITIONAL_FOOTERS: string[] = [];
const READER_NATIVE_SURFACES: ReaderNativeSurfaceSpec[] = [
  { id: 'reader-control-tts-overlay', close: 'close-action', placement: 'center', contentId: 'reader-tts-choice-content' },
  { id: 'reader-control-tts-manager-overlay', close: 'close-action', placement: 'center',
    contentId: 'reader-tts-manager-content' },
  { id: 'reader-source-filter-sheet', close: 'native-dismiss', placement: 'bottom-center', windowEdge: true },
  { id: 'reader-source-v9-check-sheet', close: 'close-action', placement: 'bottom-center', windowEdge: true },
  { id: 'reader-search-sheet:filter', close: 'native-dismiss', placement: 'bottom-center', windowEdge: true },
  { id: 'reader-search-sheet:task', close: 'native-dismiss', placement: 'bottom-center', windowEdge: true },
  { id: 'reader-bookshelf-more-sheet', close: 'native-dismiss', placement: 'bottom-center', windowEdge: true },
  { id: 'reader-bookshelf-book-action-sheet', close: 'native-dismiss', placement: 'bottom-center', windowEdge: true },
  { id: 'reader-control-more-menu', close: 'native-dismiss', placement: 'bottom-center', windowEdge: true },
  { id: 'reader-detail-more-sheet', close: 'native-dismiss', placement: 'bottom-center', windowEdge: true },
  { id: 'reader-download:sheet', close: 'native-dismiss', placement: 'bottom-center', windowEdge: true },
];

interface ReaderNativeFeatureSpec {
  id: string;
  trigger: string;
  absentOrHidden?: string[];
  required: string[];
  anyVisible?: string[];
}

const NATIVE_FEATURES: ReaderNativeFeatureSpec[] = [
  { id: 'tts-transport', trigger: 'reader-control-tts-transport-toggle',
    required: ['reader-control-tts-transport-previous', 'reader-control-tts-transport-next', 'reader-control-tts-transport-stop'] },
  { id: 'auto-page-transport', trigger: 'reader-control-auto-page-transport-toggle',
    required: ['reader-control-auto-page-transport-previous', 'reader-control-auto-page-transport-next', 'reader-control-auto-page-transport-stop'] },
  { id: 'online-tts-editor', trigger: 'reader-control-tts-manager-overlay', required: ['reader-tts-manager-form', 'reader-tts-manager-content'] },
  { id: 'source-v9-import-review', trigger: 'reader-source-v9-import-review', required: ['reader-source-v9-import'] },
  { id: 'source-group-select', trigger: 'reader-source-group-panel', required: ['reader-source-group-search', 'reader-source-v9-manage-groups'] },
  { id: 'reading-appearance', trigger: 'reader-control-module-appearance', required: [],
    anyVisible: READER_THEME_DEFINITIONS.map((theme: ReaderThemeDefinition): string => `reader-control-theme-${theme.id}`) },
  { id: 'reader-control-quick-home', trigger: 'reader-control-motion-dock',
    absentOrHidden: ['reader-control-quick-content-surface', 'reader-control-full-content-surface',
      'reader-control-tts-transport-toggle', 'reader-control-auto-page-transport-toggle',
      'reader-control-module-tts', 'reader-control-module-autoPage', 'reader-control-module-appearance',
      'reader-control-module-settings', 'reader-control-module-directory', 'reader-control-module-search',
      'reader-control-module-replace'],
    required: ['reader-control-island-grabber', 'reader-control-chapter-progress-card'] },
];

function hitMode(value?: string | number): LayoutAuditHitTest | undefined {
  if (value === HitTestMode.BLOCK_DESCENDANTS || value === 'HitTestMode.BlockDescendants') return 'block-descendants';
  if (value === HitTestMode.None || value === 'HitTestMode.None') return 'none';
  if (value === HitTestMode.Block || value === 'HitTestMode.Block') return 'block';
  if (value === HitTestMode.Default || value === 'HitTestMode.Default') return 'default';
  if (value === HitTestMode.Transparent || value === 'HitTestMode.Transparent') return 'transparent';
  return undefined;
}

function bool(value?: boolean | string): boolean | undefined {
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  return undefined;
}

function mayPaint(value?: string): boolean {
  if (typeof value !== 'string' || value.length === 0) return false;
  const color = value.toUpperCase();
  return color !== 'TRANSPARENT' && color !== 'COLOR.TRANSPARENT' && !/^#00[0-9A-F]{6}$/.test(color);
}

interface ReaderInspectorLinearGradient {
  colors?: Array<[string, number] | string>;
}

function linearGradientMayPaint(gradient?: string | Object): boolean {
  if (gradient === undefined) return false;
  try {
    const raw = typeof gradient === 'string' ? JSON.parse(gradient) as ReaderInspectorLinearGradient :
      gradient as ReaderInspectorLinearGradient;
    if (Array.isArray(raw?.colors)) {
      return raw.colors.some((stop): boolean => mayPaint(Array.isArray(stop) ? stop[0] : stop));
    }
  } catch (_) {
    return typeof gradient === 'string' && gradient.length > 0 && gradient !== 'undefined';
  }
  return false;
}

function nativeInspector(node: FrameNode, nativeId: number): ReaderNativeInspectorAttributes | undefined {
  try {
    const raw: Object = node.getInspectorInfo();
    const info = (typeof raw === 'string' ? JSON.parse(raw) : raw) as ReaderNativeInspectorNode;
    return info?.$ID === nativeId ? info.$attrs : undefined;
  } catch (_) { return undefined; }
}

function reflowWordBreak(value?: number | string): WordBreak | undefined {
  if (value === WordBreak.NORMAL || value === 'normal') return WordBreak.NORMAL;
  if (value === WordBreak.BREAK_ALL || value === 'break-all') return WordBreak.BREAK_ALL;
  if (value === WordBreak.BREAK_WORD || value === 'break-word') return WordBreak.BREAK_WORD;
  if (value === WordBreak.HYPHENATION || value === 'hyphenation') return WordBreak.HYPHENATION;
  return undefined;
}

function reflowTextHeight(context: UIContext, content: string, frame: LayoutInvariantRect,
  attrs: ReaderNativeInspectorAttributes, matchInspectorStyle: boolean = false): number | undefined {
  try {
    const weight = typeof attrs.fontWeight === 'string' ?
      attrs.fontWeight.replace(/^FontWeight\./, '').replace(/^W([1-9]00)$/, '$1').toLowerCase() : attrs.fontWeight;
    const required = context.getMeasureUtils().measureTextSize({ textContent: content,
      constraintWidth: matchInspectorStyle ? `${context.vp2px(frame.width)}px` : frame.width,
      fontSize: attrs.fontSize, fontFamily: attrs.fontFamily, lineHeight: attrs.lineHeight,
      fontWeight: matchInspectorStyle ? weight : undefined,
      letterSpacing: matchInspectorStyle ? attrs.letterSpacing : undefined,
      wordBreak: matchInspectorStyle ? reflowWordBreak(attrs.wordBreak) : undefined,
    });
    const height = context.px2vp(Number(required.height));
    return Number.isFinite(height) && height > 0 ? height : undefined;
  } catch (_) { return undefined; }
}

function inspectorTextStyle(attrs: ReaderNativeInspectorAttributes): LayoutInvariantMountedTextStyle {
  return { fontSize: attrs.fontSize, fontFamily: attrs.fontFamily, fontWeight: attrs.fontWeight,
    letterSpacing: attrs.letterSpacing, lineHeight: attrs.lineHeight, wordBreak: attrs.wordBreak, maxFontScale: attrs.maxFontScale };
}

function recordTextReflow(context: UIContext, node: LayoutInvariantNativeNode,
  attrs?: ReaderNativeInspectorAttributes): void {
  const content = attrs?.content;
  const frame = node.bounds;
  if (node.type !== 'Text' || typeof content !== 'string' || content.trim().length === 0 ||
    (typeof attrs?.fontSize !== 'number' && typeof attrs?.fontSize !== 'string') ||
    frame === undefined || frame.width <= 0) return;
  const overflow = typeof attrs.textOverflow === 'string' ? attrs.textOverflow.toLowerCase() : '';
  if (overflow.includes('ellipsis') || overflow.includes('marquee')) return;
  const reflow: LayoutInvariantTextReflow = { independentHeightVp: reflowTextHeight(context, content, frame, attrs) };
  // The import label shrink-wraps its explicit bold face and negative tracking.
  // Use that same style at its measured pixel width for the independent check.
  if (node.id === READER_LAYOUT_IMPORT_LABEL_TEXT_ID || measuredTextReflowClips(node.id, frame.height, reflow) === true) {
    reflow.style = inspectorTextStyle(attrs);
    reflow.matchedStyleHeightVp = reflowTextHeight(context, content, frame, attrs, true);
  }
  node.textClipped = measuredTextReflowClips(node.id, frame.height, reflow);
  node.textReflow = reflow;
}

function measuredInk(context: UIContext, frame: LayoutInvariantRect, layout: LayoutManager,
  start: number, end: number): LayoutInvariantRect[] {
  const boxes = layout.getRectsForRange({ start, end }, graphicsText.RectWidthStyle.TIGHT, graphicsText.RectHeightStyle.TIGHT);
  return boxes.map((box: TextBox): LayoutInvariantRect => ({
    x: frame.x + context.px2vp(box.rect.left), y: frame.y + context.px2vp(box.rect.top),
    width: context.px2vp(box.rect.right - box.rect.left), height: context.px2vp(box.rect.bottom - box.rect.top),
  }));
}

function mountedTextEvidence(context: UIContext, node: FrameNode, frame?: LayoutInvariantRect,
  attrs?: ReaderNativeInspectorAttributes): LayoutInvariantMountedTextEvidence {
  const content = attrs?.content;
  const diagnostics: LayoutInvariantMountedTextDiagnostics = { expectedUtf16: content?.length };
  const missing: LayoutInvariantMountedTextEvidence = { status: 'missing', diagnostics };
  if (frame === undefined || attrs === undefined || typeof content !== 'string' || content.length === 0) return missing;
  diagnostics.style = inspectorTextStyle(attrs);
  diagnostics.independentHeightVp = reflowTextHeight(context, content, frame, attrs);
  diagnostics.matchedStyleHeightVp = reflowTextHeight(context, content, frame, attrs, true);
  try {
    const controller = node.getCustomProperty(READER_LAYOUT_MOUNTED_TEXT_CONTROLLER) as TextController | undefined;
    if (controller === undefined) return missing;
    const layout = controller.getLayoutManager();
    const count = layout.getLineCount();
    diagnostics.lineCount = count;
    if (!Number.isSafeInteger(count) || count <= 0 || count > content.length) return missing;
    const lines: LayoutInvariantTextLineRange[] = [];
    for (let index = 0; index < count; index++) {
      const line = layout.getLineMetrics(index);
      lines.push({ start: line.startIndex, end: line.endIndex });
    }
    const length = content.length;
    const tailStart = (content.codePointAt(length - 2) ?? 0) > 0xFFFF ? length - 2 : length - 1;
    const evidence = measureMountedTextEvidence(length, lines, measuredInk(context, frame, layout, 0, length),
      measuredInk(context, frame, layout, tailStart, length));
    evidence.diagnostics = diagnostics;
    return evidence;
  } catch (_) { return missing; }
}

function hasArea(rect?: LayoutInvariantRect): boolean {
  return rect !== undefined && rect.width > 0 && rect.height > 0;
}

function containedFrame(rect?: LayoutInvariantRect, clip?: LayoutInvariantRect): boolean {
  return rect !== undefined && hasArea(rect) && (clip === undefined || (rect.x >= clip.x - 2 && rect.y >= clip.y - 2 &&
    rect.x + rect.width <= clip.x + clip.width + 2 && rect.y + rect.height <= clip.y + clip.height + 2));
}

function intersectFrame(rect?: LayoutInvariantRect, clip?: LayoutInvariantRect): LayoutInvariantRect | undefined {
  if (rect === undefined || clip === undefined) return rect;
  const x = Math.max(rect.x, clip.x);
  const y = Math.max(rect.y, clip.y);
  return { x, y, width: Math.min(rect.x + rect.width, clip.x + clip.width) - x,
    height: Math.min(rect.y + rect.height, clip.y + clip.height) - y };
}

function nativeSurfaceHint(node: FrameNode): LayoutInvariantSurfaceHint | undefined {
  try {
    const property = node.getCustomProperty(READER_LAYOUT_SURFACE_HINT);
    return property !== undefined && property !== null && typeof property === 'object' ? property as LayoutInvariantSurfaceHint : undefined;
  } catch (_) { return undefined; }
}

function nativePopupBubbleBounds(context: UIContext, node: FrameNode, contentBounds?: LayoutInvariantRect):
  LayoutInvariantRect | undefined {
  if (contentBounds === undefined || !hasArea(contentBounds)) return undefined;
  // The Popup node owns the full-window mask. Its direct child owns the bubble and arrow.
  try {
    let child = node;
    for (let depth = 0; depth < 16; depth += 1) {
      const parent = child.getParent();
      if (parent === null) return undefined;
      if (parent.getNodeType().toLowerCase() === 'popup') {
        const offset = child.getPositionToWindowWithTransform();
        const measured = child.getMeasuredSize();
        const bubble: LayoutInvariantRect = { x: Number(offset.x), y: Number(offset.y),
          width: context.px2vp(Number(measured.width)), height: context.px2vp(Number(measured.height)) };
        return containedFrame(contentBounds, bubble) ? bubble : undefined;
      }
      child = parent;
    }
  } catch (_) { return undefined; }
  return undefined;
}

function nativeBooleanProperty(node: FrameNode, name: string): boolean {
  try { return node.getCustomProperty(name) === true; } catch (_) { return false; }
}

function nativeReadingPaper(node: FrameNode): string | undefined {
  try {
    const paper = node.getCustomProperty(READER_LAYOUT_READING_PAPER);
    return typeof paper === 'string' ? paper : undefined;
  } catch (_) { return undefined; }
}

function union(nodes: LayoutInvariantNativeNode[]): LayoutInvariantRect | undefined {
  let bounds: LayoutInvariantRect | undefined;
  for (const item of nodes) {
    const rect = item.bounds;
    if (rect === undefined || !hasArea(rect)) continue;
    if (bounds === undefined) { bounds = rect; continue; }
    const x = Math.min(bounds.x, rect.x);
    const y = Math.min(bounds.y, rect.y);
    bounds = { x, y, width: Math.max(bounds.x + bounds.width, rect.x + rect.width) - x,
      height: Math.max(bounds.y + bounds.height, rect.y + rect.height) - y };
  }
  return bounds;
}

/** Uses the already bounded native frame traversal. Only Debug can mount its caller. */
export class ReaderNativeLayoutAudit {
  private readonly nodes: LayoutInvariantNativeNode[] = [];
  private readonly byKey: Map<string, LayoutInvariantNativeNode> = new Map<string, LayoutInvariantNativeNode>();
  private readonly byId: Map<string, LayoutInvariantNativeNode> = new Map<string, LayoutInvariantNativeNode>();
  private serial: number = 0;

  reset(): void { this.nodes.length = 0; this.byKey.clear(); this.byId.clear(); this.serial = 0; }

  record(context: UIContext, node: FrameNode, nativeId: number, id: string, type: string, opacity: number,
    bounds: LayoutInvariantRect | undefined, clip: LayoutInvariantRect | undefined,
    nonScrollClip: LayoutInvariantRect | undefined,
    parent: ReaderNativeLayoutParent | undefined, leaf: boolean, invariantTag?: LayoutInvariantTag): LayoutInvariantNativeNode {
    const key = nativeId > 0 ? nativeId.toString() : `anon-${++this.serial}`;
    const attrs = nativeInspector(node, nativeId);
    const interactive = INTERACTIVE_TYPES.includes(type) || bool(attrs?.clickable) === true;
    const nativeMode = hitMode(attrs?.hitTestBehavior);
    const subtreeBlocked = nativeMode === 'default' &&
      nativeBooleanProperty(node, READER_LAYOUT_INPUT_SUBTREE_BLOCKED);
    const behavior: LayoutAuditHitTest | undefined = subtreeBlocked ? 'block-descendants' :
      nativeMode ?? (interactive && attrs !== undefined && attrs.hitTestBehavior === undefined ? 'default' : undefined);
    const enabled = bool(attrs?.enabled) ?? (interactive && attrs !== undefined && attrs.enabled === undefined ? true : undefined);
    const paintLayer = Number(attrs?.zIndex);
    const surfaceHint = id.length > 0 || type === 'Column' ? nativeSurfaceHint(node) : undefined;
    const scrollClip = parent?.scrollClip === true;
    // The transformed origin is one rotated corner, not the image's minimum X/Y.
    // This opt-in image paints inside its native parent's centered rotation envelope.
    const rotationEnvelope = type === 'Image' && nativeBooleanProperty(node, READER_LAYOUT_ROTATION_ENVELOPE);
    const textSlice = type === 'Text' ? readerNativeTextSliceAudit.project(nativeId, parent?.key ?? '', bounds, parent?.bounds) : undefined;
    const paintBounds = textSlice?.bounds ?? (rotationEnvelope ? parent?.bounds : bounds);
    const dock = type === 'Column' && nativeBooleanProperty(node, READER_LAYOUT_FOOTER);
    const observation: LayoutInvariantNativeNode = { key, id: id.length > 0 ? id : `${type}:${key}`,
      stableId: id.length > 0 ? id : undefined, type,
      parentKey: parent?.key ?? '', parentType: parent?.type ?? '', bounds: paintBounds,
      parentBounds: textSlice?.parentBounds ?? parent?.bounds,
      clip, nonScrollClip, scrollClip, opacity, interactive, enabled, hitTest: behavior,
      zIndex: Number.isFinite(paintLayer) ? paintLayer : undefined,
      inputAdmissionSuppressed: parent?.suppressInput === true,
      inputSubtreeDisabled: parent?.inputSubtreeDisabled === true,
      closeAction: interactive && (/(?:^|[-:])(close|cancel|collapse)(?:[-:]|$)/.test(id) ||
        attrs?.accessibilityText === '关闭' || attrs?.accessibilityText === '取消' || attrs?.accessibilityText === '收起' ||
        nativeBooleanProperty(node, READER_LAYOUT_CLOSE_CONTROL)),
      paintedLeaf: leaf && (PAINT_LEAF_TYPES.includes(type) || mayPaint(attrs?.backgroundColor) ||
        linearGradientMayPaint(attrs?.linearGradient)),
      paintedCover: leaf && !interactive && behavior === 'none' && opacity >= 0.5 &&
        (mayPaint(attrs?.backgroundColor) || linearGradientMayPaint(attrs?.linearGradient)),
      systemTabPlaceholder: type === 'Image' && id.length === 0 && !hasArea(bounds) && parent?.insideSystemTabs === true,
      surfaceHint,
      nativePopupBounds: surfaceHint?.nativePopupBubble === true ? nativePopupBubbleBounds(context, node, bounds) : undefined,
      dock,
      insideDock: dock || invariantTag?.role === 'primary-dock' || parent?.insideDock === true,
      nativeMaterialPaint: nativeBooleanProperty(node, READER_LAYOUT_NATIVE_MATERIAL) ?
        inspectReaderNativeMaterialPaint(attrs) : undefined,
      readingPaperTheme: id === 'reader-reading-stage' ? nativeReadingPaper(node) : undefined,
    };
    if (type === 'Text' && attrs?.content === '' && !hasArea(bounds)) observation.opacity = 0;
    // R13 tests the admitted native ink against the real viewport and all
    // ancestor clips. Independent whole-Text reflow still applies to titles and controls.
    if (type === 'Text' && id === READER_LAYOUT_IMPORT_HINT_TEXT_ID)
      observation.mountedText = mountedTextEvidence(context, node, bounds, attrs);
    else if (textSlice === undefined) recordTextReflow(context, observation, attrs);
    this.nodes.push(observation);
    this.byKey.set(key, observation);
    if (id.length > 0 && (this.byId.get(id)?.opacity ?? -1) < opacity) this.byId.set(id, observation);
    return observation;
  }

  private descendants(key: string): LayoutInvariantNativeNode[] {
    return this.nodes.filter((node: LayoutInvariantNativeNode): boolean => this.within(node, key));
  }

  private within(node: LayoutInvariantNativeNode, key: string): boolean {
    let parent = node.parentKey;
    let depth = 0;
    while (parent.length > 0 && depth < 128) {
      if (parent === key) return true;
      parent = this.byKey.get(parent)?.parentKey ?? '';
      depth += 1;
    }
    return false;
  }

  private surfaces(safeViewport?: LayoutInvariantRect, windowViewport?: LayoutInvariantRect): LayoutInvariantSurfaceAudit[] {
    const result: LayoutInvariantSurfaceAudit[] = [];
    for (const spec of READER_NATIVE_SURFACES) {
      const node = this.byId.get(spec.id);
      if (node === undefined || node.opacity < .1 || node.surfaceHint?.dialog === true) continue;
      const body = spec.contentId === undefined ? undefined : this.byId.get(spec.contentId);
      const close: LayoutAuditClose = spec.close === 'native-dismiss' ? 'native-dismiss' : this.closeAction(node);
      const contentHeight = body?.bounds?.height;
      const bodyViewport = body?.clip;
      const overhead = node.bounds === undefined || bodyViewport === undefined ? undefined : Math.max(0, node.bounds.height - bodyViewport.height);
      const placement = node.surfaceHint?.placement ?? spec.placement;
      const edgeViewport: LayoutInvariantRect | undefined = spec.windowEdge === true ?
        (placement === 'bottom-center' && safeViewport !== undefined && windowViewport !== undefined ?
          { x: safeViewport.x, y: safeViewport.y, width: safeViewport.width,
            height: Math.max(0, windowViewport.y + windowViewport.height - safeViewport.y) } :
          windowViewport ?? safeViewport) :
        safeViewport;
      const frame: LayoutInvariantSurfaceAudit = { id: spec.id, bounds: node.bounds,
        viewport: node.surfaceHint?.viewport ?? edgeViewport,
        placement,
        anchor: node.surfaceHint?.anchor ?? (spec.anchorId === undefined ? undefined : this.byId.get(spec.anchorId)?.bounds),
        contentBounds: body?.bounds, contentViewport: bodyViewport, expectsContentMeasurement: spec.contentId !== undefined,
        naturalHeight: contentHeight === undefined || overhead === undefined ? undefined : contentHeight + overhead,
        close, windowEdge: spec.windowEdge };
      result.push(frame);
    }
    for (const node of this.nodes) {
      if (node.surfaceHint?.dialog !== true || node.opacity < .1) continue;
      if (node.bounds !== undefined && node.clip !== undefined && !hasArea(node.clip)) continue;
      const hint = node.surfaceHint;
      const bounds = hint.nativePopupBubble === true ? node.nativePopupBounds : node.bounds;
      const viewport = hint.windowEdge === true ? windowViewport :
        hint.nativePopupBubble === true ? safeViewport : node.clip ?? safeViewport;
      const descendants = hint.contentMeasured === true ? this.descendants(node.key) : [];
      const body = descendants.find((item: LayoutInvariantNativeNode): boolean => item.parentType === 'Scroll' &&
        item.type === 'Column' && item.bounds !== undefined);
      const contentHeight = body?.bounds?.height;
      const overhead = bounds === undefined || body?.clip === undefined ? 0 : Math.max(0, bounds.height - body.clip.height);
      result.push({ id: node.id, bounds, viewport: hint.viewport ?? viewport, placement: hint.placement, anchor: hint.anchor,
        close: hint.nativeDismiss === true ? 'native-dismiss' : this.closeAction(node), scrollable: node.scrollClip, windowEdge: hint.windowEdge,
        contentBounds: body?.bounds, contentViewport: body?.clip, naturalHeight: contentHeight === undefined ? undefined : contentHeight + overhead,
        expectsContentMeasurement: hint.contentMeasured });
    }
    return result;
  }

  private closeAction(node: LayoutInvariantNativeNode): LayoutAuditClose {
    const candidates = this.descendants(node.key).filter((item: LayoutInvariantNativeNode): boolean =>
      item.closeAction === true && item.enabled !== false && item.hitTest !== 'none' && item.inputAdmissionSuppressed !== true);
    if (candidates.some((item: LayoutInvariantNativeNode): boolean => item.opacity >= .1 && containedFrame(item.bounds, item.clip)))
      return 'visible';
    return candidates.some((item: LayoutInvariantNativeNode): boolean => item.scrollClip) ? 'scroll-reachable' : 'absent';
  }

  private filterTexts(block: LayoutInvariantNativeNode): LayoutInvariantRect[] {
    const options = this.descendants(block.key).find((child: LayoutInvariantNativeNode): boolean =>
      child.id === 'reader-source-filter-options' && child.opacity >= .1);
    if (options === undefined) return [];
    // The native scan is breadth-first. Read labels in Flex child order, not discovery order.
    const labels: LayoutInvariantRect[] = [];
    for (const child of this.nodes) {
      if (child.parentKey !== options.key || child.opacity < .1) continue;
      const text = child.type === 'Text' ? child :
        this.descendants(child.key).find((item: LayoutInvariantNativeNode): boolean => item.type === 'Text' && item.opacity >= .1);
      if (text?.bounds === undefined) return [];
      labels.push(text.bounds);
    }
    return labels;
  }

  private pushBoxDensity(result: LayoutInvariantDensityAudit[], specId: string, node: LayoutInvariantNativeNode | undefined,
    viewport?: LayoutInvariantRect, skipBottomClip: boolean = false, maxChildGap?: number): void {
    if (node === undefined || node.opacity < .1 || !hasArea(node.bounds)) return;
    const bounds = node.bounds as LayoutInvariantRect;
    if (!skipBottomClip && viewport !== undefined &&
      bounds.y + bounds.height >= viewport.height - 2 && bounds.y > viewport.height - 80) return;
    const insetLeft = viewport === undefined ? undefined : bounds.x - viewport.x;
    const insetRight = viewport === undefined ? undefined : (viewport.x + viewport.width) - (bounds.x + bounds.width);
    const measurement: LayoutInvariantDensityAudit = { specId, id: node.id, bounds, contentBounds: bounds,
      insetLeft, insetRight, maxChildGap, viewportWidth: viewport?.width };
    if (specId === 'source-filter-block') {
      measurement.filterTexts = this.filterTexts(node);
    } else if (specId === 'settings-two-line-row') {
      const labels = this.descendants(node.key).filter((child: LayoutInvariantNativeNode): boolean =>
        child.type === 'Text' && child.opacity >= .1 && hasArea(child.bounds));
      if (labels.length === 2 && labels[0].parentKey === labels[1].parentKey) {
        labels.sort((left: LayoutInvariantNativeNode, right: LayoutInvariantNativeNode): number =>
          (left.bounds as LayoutInvariantRect).y - (right.bounds as LayoutInvariantRect).y);
        measurement.titleText = labels[0].bounds;
        measurement.subtitleText = labels[1].bounds;
      }
    } else if (specId === 'detail-preview-row' || specId === 'detail-reading-card' || specId === 'detail-reading-card-progress') {
      const titleId = specId === 'detail-preview-row' ?
        node.id.replace('reader-detail-preview-latest:', 'reader-detail-latest-title:') : 'reader-detail-reading-title';
      for (const text of this.descendants(node.key)) {
        if (text.type !== 'Text' || text.opacity < .1) continue;
        if (text.id === titleId) measurement.titleText = text.bounds;
        if (text.id === 'reader-detail-reading-label') measurement.readingLabel = text.bounds;
        if (text.id === 'reader-detail-reading-meta') measurement.readingMeta = text.bounds;
      }
    }
    result.push(measurement);
  }

  private density(viewport?: LayoutInvariantRect): LayoutInvariantDensityAudit[] {
    const result: LayoutInvariantDensityAudit[] = [];
    const bar = this.byId.get('reader-bookshelf-search-bar');
    const lane = this.byId.get('reader-bookshelf-search-field');
    if (bar !== undefined) {
      const barContent = union(this.nodes.filter((item: LayoutInvariantNativeNode): boolean =>
        item.parentKey === bar.key && item.opacity >= .1 && item.type !== 'Blank'));
      if (barContent !== undefined) {
        result.push({ specId: 'library-search-bar', id: bar.id, bounds: bar.bounds, contentBounds: barContent });
      }
    }
    if (lane !== undefined) result.push({ specId: 'library-search-lane', id: lane.id, bounds: lane.bounds,
      contentBounds: union(this.nodes.filter((item: LayoutInvariantNativeNode): boolean =>
        item.parentKey === lane.key && item.opacity >= .1 && item.type !== 'Blank')) });
    const choices = this.byId.get('reader-tts-choice-content');
    if (choices !== undefined) result.push({ specId: 'tts-choice-content', id: choices.id, bounds: choices.bounds,
      contentBounds: union(this.nodes.filter((item: LayoutInvariantNativeNode): boolean =>
        item.parentKey === choices.key && item.opacity >= .1 && item.type !== 'Blank')) });
    for (const frame of this.nodes) {
      if (frame.opacity < .1 || !containedFrame(frame.bounds, frame.clip)) continue;
      const specId = frame.id.startsWith('reader-settings-home-group:') ? 'settings-home-group' :
        frame.id === 'reader-source-v9-import-review' ? 'source-import-review' : undefined;
      if (specId === undefined) continue;
      result.push({ specId, id: frame.id, bounds: frame.bounds,
        contentBounds: union(this.nodes.filter((item: LayoutInvariantNativeNode): boolean =>
          item.parentKey === frame.key && item.opacity >= .1 && item.type !== 'Blank')) });
    }
    this.pushBoxDensity(result, 'bookshelf-viewport-inset', this.byId.get('reader.bookshelf.viewport:0'), viewport, true);
    this.pushBoxDensity(result, 'bookshelf-view-pill', this.byId.get('reader-bookshelf-view-cover'), viewport);
    this.pushBoxDensity(result, 'bookshelf-view-pill', this.byId.get('reader-bookshelf-view-list'), viewport);
    this.pushBoxDensity(result, 'bookshelf-filter-toggle', this.byId.get('reader-bookshelf-filter-toggle'), viewport);

    const quickSurface = this.byId.get('reader-control-quick-content-surface');
    const dock = this.byId.get('reader-control-motion-dock');
    if (quickSurface !== undefined && quickSurface.opacity >= .1 && hasArea(quickSurface.bounds) && dock !== undefined) {
      const autoPage = this.byId.get('reader-control-entry-autoPage');
      const gap = autoPage !== undefined && hasArea(autoPage.bounds) && quickSurface.bounds !== undefined ?
        (autoPage.bounds as LayoutInvariantRect).y - ((quickSurface.bounds as LayoutInvariantRect).y + (quickSurface.bounds as LayoutInvariantRect).height) :
        undefined;
      this.pushBoxDensity(result, 'reader-control-island-quick', dock, viewport, true, gap);
    }
    this.pushBoxDensity(result, 'reader-control-chapter-card', this.byId.get('reader-control-chapter-progress-card'), viewport);
    this.pushBoxDensity(result, 'reader-control-bookmark-lane', this.byId.get('reader-control-chapter-bookmark-lane'), viewport);
    this.pushBoxDensity(result, 'reader-control-grabber', this.byId.get('reader-control-island-grabber'), viewport);

    this.pushBoxDensity(result, 'settings-single-row', this.byId.get('reader-settings-source-management'), viewport);
    this.pushBoxDensity(result, 'settings-single-row', this.byId.get('reader-settings-rules-management'), viewport);
    this.pushBoxDensity(result, 'settings-two-line-row', this.byId.get('reader-settings-general'), viewport);

    const sourceFilter = this.byId.get('reader-source-filter-block');
    const sourceFooter = this.byId.get('reader-source-footer');
    const groupDetail = this.byId.get('reader-source-v9-group-detail-motion');
    const groupMemberSummary = sourceFilter !== undefined && groupDetail !== undefined &&
      this.within(sourceFilter, groupDetail.key);
    this.pushBoxDensity(result, groupMemberSummary ? 'source-group-member-summary' : 'source-filter-block', sourceFilter, viewport);
    for (const chipId of ['reader-source-status-all', 'reader-source-status-enabled', 'reader-source-status-disabled', 'reader-source-status-error']) {
      this.pushBoxDensity(result, 'source-status-chip', this.byId.get(chipId), viewport);
    }

    let toggleCount = 0;
    let downloadCoverCount = 0;
    let detailPreviewCount = 0;
    for (const item of this.nodes) {
      if (item.id.startsWith('reader-toggle:') && toggleCount < 6) {
        const before = result.length;
        this.pushBoxDensity(result, 'reader-toggle', item, viewport);
        if (result.length > before) toggleCount += 1;
      } else if (item.id.endsWith(':tools:footer') || item.id.endsWith(':import:footer')) {
        this.pushBoxDensity(result, 'source-footer-action', item, viewport);
      } else if (sourceFooter !== undefined && item.type === 'Button' &&
        /^reader-source-batch-(?:enable|disable|group|check|delete)$/u.test(item.id) &&
        this.within(item, sourceFooter.key)) {
        this.pushBoxDensity(result, 'source-batch-footer-action', item, viewport);
      } else if (item.id.endsWith('"detail-source"]')) {
        const before = result.length;
        this.pushBoxDensity(result, 'detail-inline-source-target', item, viewport);
        if (result.length === before) continue;
        const pill = this.descendants(item.key).find((child: LayoutInvariantNativeNode): boolean =>
          child.id === 'reader-detail-source-pill' && child.type === 'Row' && child.opacity >= .1);
        result.push({ specId: 'detail-inline-source-action', id: 'reader-detail-source-pill', bounds: pill?.bounds });
      } else if (item.id === 'reader-detail-preview-reading') {
        const withProgress = this.descendants(item.key).some((child: LayoutInvariantNativeNode): boolean =>
          child.id === 'reader-detail-reading-progress' && child.opacity >= .1);
        this.pushBoxDensity(result, withProgress ? 'detail-reading-card-progress' : 'detail-reading-card', item, viewport);
      } else if (item.id.startsWith('reader-detail-preview-') && detailPreviewCount < 4) {
        const before = result.length;
        this.pushBoxDensity(result, 'detail-preview-row', item, viewport);
        if (result.length > before) detailPreviewCount += 1;
      } else if (item.id.startsWith('reader-download:book-title:') && downloadCoverCount < 4 &&
        item.opacity >= .1 && hasArea(item.bounds)) {
        const rowBounds = item.bounds as LayoutInvariantRect;
        if (viewport !== undefined && rowBounds.y + rowBounds.height >= viewport.height - 2) continue;
        const coverId = 'reader-download:book-cover:' + item.id.substring('reader-download:book-title:'.length);
        const covers = this.nodes.filter((child: LayoutInvariantNativeNode): boolean =>
          child.parentKey === item.key && child.id === coverId && child.type === 'Stack' &&
          child.opacity >= .1);
        const before = result.length;
        this.pushBoxDensity(result, 'download-book-cover', covers.length === 1 ? covers[0] : undefined, viewport);
        if (result.length === before) result.push({ specId: 'download-book-cover', id: coverId });
        downloadCoverCount += 1;
      }
    }
    return result;
  }

  private features(): LayoutInvariantFeatureAssertion[] {
    const result: LayoutInvariantFeatureAssertion[] = [];
    for (const feature of NATIVE_FEATURES) {
      const trigger = this.byId.get(feature.trigger);
      if (trigger === undefined || trigger.opacity < .1 || !hasArea(trigger.bounds)) continue;
      if (feature.absentOrHidden !== undefined && feature.absentOrHidden.some((id: string): boolean => {
        const node = this.byId.get(id);
        return node !== undefined && node.opacity >= .1 && hasArea(node.bounds);
      })) continue;
      if (feature.anyVisible !== undefined && !feature.anyVisible.some((id: string): boolean => {
        const node = this.byId.get(id);
        return node !== undefined && node.opacity >= .1 && containedFrame(node.bounds, node.clip);
      })) continue;
      const failed = feature.required.filter((id: string): boolean => {
        const node = this.byId.get(id);
        return node === undefined || node.opacity < .1 || !hasArea(node.bounds);
      });
      result.push({ id: feature.id, state: failed.length === 0 ? 'pass' : 'fail',
        detail: failed.length === 0 ? 'required native nodes measurable' : `missing or hidden: ${failed.join(', ')}` });
    }
    const appearance = this.byId.get('reader-control-module-appearance');
    if (appearance !== undefined && appearance.opacity >= .1 && hasArea(appearance.bounds)) {
      // Fonts and paper themes occupy different parts of the same scroll view.
      const font = this.nodes.find((node: LayoutInvariantNativeNode): boolean =>
        node.type === 'Button' && node.id.startsWith('reader-control-font-') && node.enabled === true &&
        node.hitTest !== 'none' && node.opacity >= .1 && containedFrame(node.bounds, node.clip) &&
        this.within(node, appearance.key));
      if (font !== undefined) {
        const gridMeasured = this.nodes.some((node: LayoutInvariantNativeNode): boolean =>
          node.id === 'reader-control-font-grid' && node.opacity >= .1 && hasArea(node.bounds) &&
          this.within(node, appearance.key) && this.within(font, node.key));
        result.push({ id: 'reading-appearance-font-grid', state: gridMeasured ? 'pass' : 'fail',
          detail: gridMeasured ? 'font grid and visible native font control measurable' :
            'visible font control has no measurable outer grid' });
      }
    }
    const quickContent = this.byId.get('reader-control-quick-content-surface');
    const fullContent = this.byId.get('reader-control-full-content-surface');
    const quickVisible = quickContent !== undefined && quickContent.opacity >= .1 && hasArea(quickContent.bounds);
    const fullVisible = fullContent !== undefined && fullContent.opacity >= .1 && hasArea(fullContent.bounds);
    if (quickVisible && fullVisible) {
      result.push({
        id: 'reader-control-surface-exclusivity',
        state: 'fail',
        detail: 'quick and full control content surfaces are simultaneously visible',
      });
    }
    const detailSwitch = this.sourceSwitchDetailInlineFeature();
    if (detailSwitch !== undefined) result.push(detailSwitch);
    return result;
  }

  private sourceSwitchDetailInlineFeature(): LayoutInvariantFeatureAssertion | undefined {
    const visible = (node: LayoutInvariantNativeNode): boolean =>
      node.opacity >= .1 && hasArea(node.bounds) && (node.clip === undefined || hasArea(node.clip));
    const switching = this.nodes.filter((node: LayoutInvariantNativeNode): boolean =>
      node.id.startsWith('reader-source-detail-switching:') && visible(node));
    if (switching.length === 0) return undefined;
    if (switching.length > 1) {
      return { id: 'source-switch-detail-inline', state: 'fail', detail: 'multiple inline detail switching surfaces visible' };
    }
    if (this.nodes.some((node: LayoutInvariantNativeNode): boolean =>
      node.id.startsWith('reader-source-progress:') && visible(node))) {
      return { id: 'source-switch-detail-inline', state: 'fail',
        detail: 'full-screen source progress visible alongside detail switching' };
    }
    const target = switching[0];
    const scopeMatch = /^reader-source-detail-switching:(\d+)$/u.exec(target.id);
    if (scopeMatch === null) {
      return { id: 'source-switch-detail-inline', state: 'fail', detail: `invalid switching surface id: ${target.id}` };
    }
    const scopeId = scopeMatch[1];
    const drawers = this.nodes.filter((node: LayoutInvariantNativeNode): boolean =>
      /^reader-source-drawer:\d+:\d+:0$/u.test(node.id) && visible(node));
    const matching = drawers.filter((drawer: LayoutInvariantNativeNode): boolean => {
      const parsed = /^reader-source-drawer:(\d+):(\d+):0$/u.exec(drawer.id);
      if (parsed === null || parsed[1] !== scopeId) return false;
      const closeId = `reader-source-close:${scopeId}:${parsed[2]}:0`;
      const hasClose = this.nodes.some((close: LayoutInvariantNativeNode): boolean =>
        close.id === closeId && visible(close) && this.within(close, drawer.key));
      const clippedFrame = target.clip !== undefined ? intersectFrame(target.bounds, target.clip) : target.bounds;
      return hasClose && this.within(target, drawer.key) &&
        containedFrame(target.bounds, drawer.bounds) && containedFrame(clippedFrame, drawer.bounds);
    });
    if (drawers.length !== 1 || matching.length !== 1) {
      return { id: 'source-switch-detail-inline', state: 'fail',
        detail: `${target.id} is not contained by its owning active source-switch drawer` };
    }
    return { id: 'source-switch-detail-inline', state: 'pass', detail: `inline switching owned by ${matching[0].id}` };
  }

  build(metrics: ReaderWindowMetricsSnapshot, route: string, tagged: LayoutInvariantNode[], complete: boolean, appScheme: string):
    LayoutInvariantNativeSample {
    const viewport: LayoutInvariantRect | undefined = metrics.ready ?
      { x: 0, y: 0, width: metrics.windowRect.width, height: metrics.windowRect.height } : undefined;
    const safe = readerOverlayViewport(metrics);
    const top = route === 'reading' ? safe.top : Math.max(safe.top, readerStableInteractiveSafeTop(metrics));
    const bottom = route === 'reading' ? readerInteractiveSafeBottom(metrics) : readerStableInteractiveSafeBottom(metrics);
    const safeViewport: LayoutInvariantRect | undefined = metrics.ready ? { x: safe.left, y: top, width: safe.width,
      height: Math.max(0, Math.min(safe.top + safe.height, metrics.windowRect.height - bottom) - top) } : undefined;
    const dockBounds: LayoutInvariantRect[] = [];
    for (const item of tagged) {
      if (item.tag.role === 'primary-dock' && item.bounds !== undefined && item.opacity >= .1) dockBounds.push(item.bounds);
    }
    for (const item of this.nodes) {
      if (item.dock === true && item.bounds !== undefined && item.opacity >= .1 && hasArea(item.bounds)) dockBounds.push(item.bounds);
    }
    const stage = this.byId.get('reader-reading-stage');
    const visibleTextReader = route === 'reading' && stage !== undefined && stage.opacity >= .1 && hasArea(stage.bounds);
    const themeId = visibleTextReader ? stage?.readingPaperTheme : undefined;
    const paper = READER_THEME_DEFINITIONS.find((theme: ReaderThemeDefinition): boolean => theme.id === themeId);
    const preferences = AppStorage.get<ReaderNavigationPreferences>('readerNavigationAppearancePreferences');
    const readingPaletteChecks = evaluateReaderIslandContrast(readerIslandContrastPalette(appScheme),
      paper === undefined ? [] : [paper], preferences);
    if (paper !== undefined) {
      readingPaletteChecks.push(evaluateReadingDialogBackdropContrast(appScheme, paper.paperStart, preferences));
    }
    const compactViewport = metrics.windowRect.width > 0 && metrics.windowRect.width < 600;
    const settingsHomeVisible = route === 'settings' && this.nodes.some((node: LayoutInvariantNativeNode): boolean =>
      node.opacity >= .1 && hasArea(node.bounds) &&
      (node.id.startsWith('reader-settings-home-group:') || node.id === 'reader-settings-general'));
    const expectDock = route === 'detail' ||
      route === 'bookshelfMultiSelect' ||
      (compactViewport && (route === 'bookshelf' || route === 'discover' || settingsHomeVisible));
    return { route, viewport, safeViewport, nodes: this.nodes, complete, dockBounds, expectDock,
      readingPaletteChecks, readingPaletteSource: paper === undefined ? appScheme : `${appScheme}/${paper.id}`,
      readingPaperEvidenceMissing: visibleTextReader && paper === undefined,
      surfaces: this.surfaces(safeViewport, viewport), density: this.density(viewport), features: this.features() };
  }
}
