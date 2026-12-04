import { FrameNode, UIContext } from '@kit.ArkUI';
import { ReaderUIVerificationProbe } from '../../../app/diagnostics/ReaderUIVerificationProbe';
import { readerMotionNowMs } from '../../../ui/foundation/ReaderMotionClock';
import {
  sampleReaderControlSession, type ReaderControlLocation, type ReaderControlSessionState,
} from './ReaderControlSessionState';
import type {
  ReaderControlVerificationDirection, ReaderControlVerificationRequest, ReaderControlVerificationSession,
} from './ReaderControlVerificationSession';
import { ReaderStartupTrace, type ReaderTtsCapsuleTiming } from '../../../common/ReaderStartupTrace';
import type { ReaderSessionLaunchTransaction } from './ReaderSessionLaunchController';
import type { ReaderSessionLaunchGeometry } from './ReaderSessionLaunchPresentation';

const ACTORS: string[] = ['reader-control-motion-shell', 'reader-control-motion-grabber',
  'reader-control-motion-dock', 'reader-control-content-host'];
const CONTENT_CLIP: string = 'reader-control-motion-content-clip';
const MODULES: string[] = ['home', 'directory', 'tts', 'appearance', 'settings', 'search', 'autoPage', 'replace'];
const MAX_EXPORTS: number = 8;
const MAX_FRAMES: number = 72;
const MAX_ANCESTORS: number = 24;
const MAX_INSPECTOR_TEXT: number = 262144;
const EXPORT_BLOCK_INTERVAL_MS: number = 100;
const EXPORT_SCHEDULER_SLACK_MS: number = 1000;

export interface MotionPoint {
  x: number;
  y: number;
}

interface MotionRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface MotionVector {
  x: number;
  y: number;
  z: number;
}

interface MotionScale extends MotionVector {
  centerX: number;
  centerY: number;
}

interface MotionRotation extends MotionScale {
  angle: number;
}

interface InspectorAttributes {
  zIndex?: number | string;
  borderRadius?: string;
  clip?: string | boolean;
}

/** The opaque SDK return is only used for this allowlist. Shape drift leaves fields absent. */
interface InspectorNode {
  $ID?: number;
  $attrs?: InspectorAttributes;
}

interface MotionAncestor {
  uniqueId: number;
  parentUniqueId?: number;
  clipToFrame: boolean;
  zIndex?: number;
  borderRadiusVp?: number;
  clip?: string | boolean;
  windowOriginVp?: MotionPoint;
  measuredSizeVp?: MotionRect;
}

export interface MotionActor {
  id: string;
  mounted: boolean;
  uniqueId?: number;
  parentUniqueId?: number;
  layoutRectVp?: MotionRect;
  localOriginVp?: MotionPoint;
  windowOriginVp?: MotionPoint;
  translateVp?: MotionVector;
  scale?: MotionScale;
  rotation?: MotionRotation;
  matrix?: number[];
  opacity?: number;
  visible?: boolean;
  clipToFrame?: boolean;
  ancestors?: MotionAncestor[];
  ancestorChainComplete?: boolean;
  zIndex?: number;
  borderRadiusVp?: number;
  inspectorClip?: string | boolean;
  inspectorSource?: string;
  missing?: string;
}

export interface ReaderControlVerificationLayoutInputs {
  dockLeftVp: number;
  dockTopVp: number;
  widthVp: number;
  fullHeightVp: number;
  quickHeightVp: number;
  quickContentHeightVp: number;
  fullContentHeightVp: number;
  fullContentTopVp: number;
}

interface MotionFrame {
  index: number;
  phase: 'start' | 'progress' | 'endpoint' | 'pointer';
  frameTimeNs: number;
  captureStartMs: number;
  captureEndMs: number;
  observationPhase: 'before-runtime-publication' | 'after-endpoint-publication' | 'after-pointer-publication';
  runtimeElapsedMs: number | null;
  runtimeTickMs: number;
  runtimeElapsedSource: 'runtime-transition' | 'runtime-tick-delta';
  runtimeDurationMs: number;
  visibilityProgress: number;
  expansionProgress: number;
  runtimeLayoutOffsetVp: number;
  runtimeEpoch: number;
  runtimeTicket: number;
  density: number;
  content: ReaderControlLocation;
  actors: MotionActor[];
  contentClip: MotionActor;
  mountedContent?: MotionActor;
  attachedContentIds?: string[];
  contentAdmitted?: boolean;
  pointerWindowYVp?: number;
  pointerStartWindowYVp?: number;
  layoutInputs?: ReaderControlVerificationLayoutInputs;
  heldPointerId?: number;
  runtimeProgress?: number;
  continuationSlope?: number;
}

interface MotionExport {
  readonly readingId: string;
  readonly transitionId: string;
  readonly direction: ReaderControlVerificationDirection;
  readonly target: ReaderControlLocation;
  readonly origin: string;
  readonly epoch: number;
  readonly frames: MotionFrame[];
  readonly blockCount: number;
  readonly droppedSamples: number;
  readonly endReason: string;
  readonly deadlineMs: number;
}

function readOwnInspectorAttrs(node: FrameNode | null, attrs: Map<number, InspectorAttributes>): void {
  if (node === null) return;
  try {
    if (node.isDisposed() || !node.isAttached()) return;
    const id = node.getUniqueId();
    if (!Number.isSafeInteger(id)) return;
    const raw: Object = node.getInspectorInfo();
    if (typeof raw === 'string' && raw.length > MAX_INSPECTOR_TEXT) return;
    const root: InspectorNode = (typeof raw === 'string' ? JSON.parse(raw) : raw) as InspectorNode;
    if (root === undefined || root === null || typeof root !== 'object' || root.$ID !== id) return;
    const attributes = root.$attrs;
    if (attributes === undefined || attributes === null || typeof attributes !== 'object') return;
    // Keep only same-frame attributes from this exact attached node. The
    // inspector response can omit children and can contain private text.
    attrs.set(id, { zIndex: attributes.zIndex, borderRadius: attributes.borderRadius, clip: attributes.clip });
  } catch (_) {
    // Geometry remains usable when a node's Inspector fields are unavailable.
  }
}

function inspectorZ(attrs: InspectorAttributes | undefined): number | undefined {
  const z = attrs?.zIndex;
  if (typeof z === 'number' && Number.isSafeInteger(z)) return z;
  if (typeof z === 'string' && /^-?\d+$/.test(z) && Number.isSafeInteger(Number(z))) return Number(z);
  return undefined;
}

function inspectorRadiusVp(attrs: InspectorAttributes | undefined): number | undefined {
  const radius = attrs?.borderRadius;
  if (typeof radius !== 'string' || !/^\d+(?:\.\d+)?vp$/.test(radius)) return undefined;
  return Number(radius.slice(0, -2));
}

function inspectorClip(attrs: InspectorAttributes | undefined): string | boolean | undefined {
  const clip = attrs?.clip;
  if (clip === true || clip === false || clip === 'true' || clip === 'false') return clip;
  // OpenHarmony inspector describes clip shapes in a stringified object. Do
  // not forward the object, path data, or any unexpected inspector values.
  if (typeof clip === 'string' && clip.length < 256 && clip.startsWith('{')) return 'shape-present';
  return undefined;
}

function recordAncestor(node: FrameNode, parent: FrameNode | null, context: UIContext,
  attrs: Map<number, InspectorAttributes>): MotionAncestor {
  const uniqueId = node.getUniqueId();
  const attributes = attrs.get(uniqueId);
  const clips = node.isClipToFrame();
  const fact: MotionAncestor = { uniqueId: uniqueId, parentUniqueId: parent?.getUniqueId(), clipToFrame: clips,
    zIndex: inspectorZ(attributes), borderRadiusVp: inspectorRadiusVp(attributes), clip: inspectorClip(attributes) };
  if (clips) {
    const origin = node.getPositionToWindowWithTransform();
    const size = node.getMeasuredSize();
    fact.windowOriginVp = { x: origin.x, y: origin.y };
    fact.measuredSizeVp = { x: origin.x, y: origin.y, width: context.px2vp(size.width), height: context.px2vp(size.height) };
  }
  return fact;
}

function recordActorIdentity(id: string, node: FrameNode | null, context: UIContext,
  attrs: Map<number, InspectorAttributes>, ancestorsById: Map<number, MotionAncestor>): MotionActor {
  const fact: MotionActor = { id: id, mounted: false };
  if (node === null) return fact;
  try {
    if (node.isDisposed() || !node.isAttached()) return fact;
    fact.mounted = true;
    fact.uniqueId = node.getUniqueId();
    let parent = node.getParent();
    fact.parentUniqueId = parent?.getUniqueId();
    const ancestors: MotionAncestor[] = [];
    while (parent !== null && ancestors.length < MAX_ANCESTORS && !parent.isDisposed()) {
      const next = parent.getParent();
      const parentId = parent.getUniqueId();
      let observed = ancestorsById.get(parentId);
      if (observed === undefined) {
        observed = recordAncestor(parent, next, context, attrs);
        ancestorsById.set(parentId, observed);
      }
      ancestors.push(observed);
      parent = next;
    }
    fact.ancestors = ancestors;
    fact.ancestorChainComplete = parent === null;
  } catch (_) {
    fact.missing = 'NODE_READ_FAILED';
  }
  return fact;
}

function recordActor(id: string, node: FrameNode | null, context: UIContext,
  attrs: Map<number, InspectorAttributes>, ancestorsById: Map<number, MotionAncestor>): MotionActor {
  const fact = recordActorIdentity(id, node, context, attrs, ancestorsById);
  if (node === null || !fact.mounted || fact.uniqueId === undefined) return fact;
  try {
    const attributes = attrs.get(fact.uniqueId);
    fact.opacity = node.getOpacity();
    fact.visible = node.isVisible();
    fact.clipToFrame = node.isClipToFrame();
    fact.zIndex = inspectorZ(attributes);
    fact.borderRadiusVp = inspectorRadiusVp(attributes);
    fact.inspectorClip = inspectorClip(attributes);
    if (attributes !== undefined) fact.inspectorSource = 'FrameNode.getInspectorInfo';
    const info = context.getComponentUtils().getRectangleById(id);
    fact.layoutRectVp = { x: context.px2vp(info.windowOffset.x), y: context.px2vp(info.windowOffset.y),
      width: context.px2vp(info.size.width), height: context.px2vp(info.size.height) };
    fact.localOriginVp = { x: context.px2vp(info.localOffset.x), y: context.px2vp(info.localOffset.y) };
    const origin = node.getPositionToWindowWithTransform();
    fact.windowOriginVp = { x: origin.x, y: origin.y };
    // The SDK declares these lengths in vp and the angle in degrees.
    fact.translateVp = { x: info.translate.x, y: info.translate.y, z: info.translate.z };
    fact.scale = { x: info.scale.x, y: info.scale.y, z: info.scale.z,
      centerX: info.scale.centerX, centerY: info.scale.centerY };
    fact.rotation = { x: info.rotate.x, y: info.rotate.y, z: info.rotate.z, angle: info.rotate.angle,
      centerX: info.rotate.centerX, centerY: info.rotate.centerY };
    fact.matrix = Array.from(info.transform);
  } catch (_) {
    fact.missing = 'NODE_READ_FAILED';
  }
  return fact;
}

export function readReaderControlNativeActor(context: UIContext, id: string): MotionActor {
  const node = context.getAttachedFrameNodeById(id);
  const attrs = new Map<number, InspectorAttributes>();
  readOwnInspectorAttrs(node, attrs);
  return recordActor(id, node, context, attrs, new Map<number, MotionAncestor>());
}

/** Reads one private observation frame and reuses only that frame's ancestor facts. */
export function readReaderControlNativeActors(context: UIContext, ids: string[]): MotionActor[] {
  const nodes = ids.map((id: string): FrameNode | null => context.getAttachedFrameNodeById(id));
  const attrs = new Map<number, InspectorAttributes>();
  for (const node of nodes) readOwnInspectorAttrs(node, attrs);
  const ancestorsById = new Map<number, MotionAncestor>();
  return ids.map((id: string, index: number): MotionActor => recordActor(id, nodes[index], context, attrs, ancestorsById));
}

export interface ReaderControlPopupOwnerObservation {
  status: 'scroll-unavailable' | 'ancestor-unexposed' | 'known-owner-unavailable' | 'read-failed' | 'measured';
  relation?: 'scroll-ancestor' | 'known-host';
  uniqueId?: number;
  scrollUniqueId?: number;
  type?: string;
  opacity?: number;
  windowOriginVp?: MotionPoint;
  parentOriginVp?: MotionPoint;
  widthVp?: number;
  heightVp?: number;
  zIndex?: number;
  clipToFrame?: boolean;
}

export function readReaderControlPopupOwner(context: UIContext, menu: MotionActor,
  knownPopupId: number): ReaderControlPopupOwnerObservation {
  const result: ReaderControlPopupOwnerObservation = { status: 'scroll-unavailable' };
  try {
    let host: FrameNode | null = null;
    if (menu.mounted && menu.uniqueId !== undefined) {
      const scroll = context.getAttachedFrameNodeById(menu.id);
      if (scroll === null || scroll.isDisposed() || !scroll.isAttached() ||
        scroll.getUniqueId() !== menu.uniqueId || scroll.getNodeType() !== 'Scroll') return result;
      let ancestor = scroll.getParent();
      result.status = 'ancestor-unexposed';
      for (let depth = 0; depth < 6 && ancestor !== null && !ancestor.isDisposed(); depth += 1) {
        if (ancestor.getNodeType() === 'Popup') {
          host = ancestor;
          result.relation = 'scroll-ancestor';
          result.scrollUniqueId = menu.uniqueId;
          break;
        }
        ancestor = ancestor.getParent();
      }
    } else if (knownPopupId > 0) {
      result.status = 'known-owner-unavailable';
      const known = context.getFrameNodeByUniqueId(knownPopupId);
      if (known !== null && !known.isDisposed() && known.getUniqueId() === knownPopupId && known.getNodeType() === 'Popup') {
        host = known;
        result.relation = 'known-host';
      }
    }
    if (host === null || !host.isAttached()) return result;
    const uniqueId = host.getUniqueId();
    result.uniqueId = uniqueId;
    result.type = 'Popup';
    const origin = host.getPositionToWindowWithTransform();
    const parentOrigin = host.getPositionToParentWithTransform();
    const size = host.getMeasuredSize();
    const attrs = new Map<number, InspectorAttributes>();
    readOwnInspectorAttrs(host, attrs);
    result.windowOriginVp = { x: origin.x, y: origin.y };
    result.parentOriginVp = { x: parentOrigin.x, y: parentOrigin.y };
    result.widthVp = context.px2vp(size.width);
    result.heightVp = context.px2vp(size.height);
    result.opacity = host.getOpacity();
    result.clipToFrame = host.isClipToFrame();
    result.zIndex = inspectorZ(attrs.get(uniqueId));
    result.status = 'measured';
  } catch (_) {
    result.status = 'read-failed';
  }
  return result;
}

/** Only read during a selected normal owner transition. Export after its last frame. */
export class ReaderControlVerificationMotion {
  private request: ReaderControlVerificationRequest | undefined = undefined;
  private frames: MotionFrame[] = [];
  private droppedSamples: number = 0;
  private nextIndex: number = 0;
  private readonly pendingExports: MotionExport[] = [];
  private pendingExport: MotionExport | undefined = undefined;
  private exportTimer: number = -1;

  sample(request: ReaderControlVerificationRequest, context: UIContext, state: ReaderControlSessionState,
    content: ReaderControlLocation, frameTimeNs: number, runtimeTickMs: number, ticket: number, offsetY: number,
    endpoint: boolean, layoutInputs?: ReaderControlVerificationLayoutInputs, continuationSlope?: number,
    pointerWindowYVp?: number, pointerStartWindowYVp?: number, contentAdmitted?: boolean): void {
    if (!ReaderUIVerificationProbe.enabled()) return;
    const previousRequest = this.request;
    if (previousRequest?.transitionId !== request.transitionId || previousRequest?.accepted.epoch !== request.accepted.epoch) {
      if (previousRequest !== undefined) this.finish('interrupted', previousRequest.transitionId);
      this.request = request;
    }
    const index = this.nextIndex++;
    if (this.frames.length >= MAX_FRAMES) {
      this.droppedSamples += 1;
      return;
    }
    const start = readerMotionNowMs();
    try {
      const attachedActors = ACTORS.map((id: string): FrameNode | null => context.getAttachedFrameNodeById(id));
      const attachedClip = context.getAttachedFrameNodeById(CONTENT_CLIP);
      const attrs = new Map<number, InspectorAttributes>();
      // Populate the same-frame values before walking any actor's ancestors,
      // so the content host can resolve its actual clip owner's observation.
      for (const node of attachedActors) readOwnInspectorAttrs(node, attrs);
      readOwnInspectorAttrs(attachedClip, attrs);
      const contentId = content.level === 'secondary' ? 'reader-control-module-' + content.module : 'reader-control-module-home';
      let contentNode: FrameNode | null = null;
      const attachedContentIds: string[] = [];
      if (layoutInputs !== undefined) {
        for (const module of MODULES) {
          const id = 'reader-control-module-' + module;
          const node = context.getAttachedFrameNodeById(id);
          if (node === null || node.isDisposed() || !node.isAttached()) continue;
          attachedContentIds.push(id);
          if (id === contentId) contentNode = node;
        }
      }
      const ancestorsById = new Map<number, MotionAncestor>();
      const actors = ACTORS.map((id: string, index: number): MotionActor =>
        recordActor(id, attachedActors[index], context, attrs, ancestorsById));
      const contentClip = recordActor(CONTENT_CLIP, attachedClip, context, attrs, ancestorsById);
      const pointer = state.heldPointerId >= 0;
      // The host actor supplies the full geometry and transforms; the module
      // read proves which native content is attached within that same host.
      const mountedContent = layoutInputs === undefined ? undefined :
        recordActorIdentity(contentId, contentNode, context, attrs, ancestorsById);
      const visual = sampleReaderControlSession(state);
      const previous = this.frames[this.frames.length - 1];
      const prior = this.frames[this.frames.length - 2];
      // The reducer removes the transition on commit. Recover elapsed time
      // from the preceding observation and the actual clock tick supplied to
      // runtime, instead of substituting the configured duration.
      let elapsedMs: number | null = state.transition?.elapsedMs ?? null;
      if (endpoint && previous !== undefined && prior !== undefined &&
        previous.runtimeElapsedMs !== null && previous.runtimeTickMs === runtimeTickMs &&
        previous.runtimeTicket === ticket && prior.runtimeTicket === ticket) {
        elapsedMs = previous.runtimeElapsedMs + Math.max(0, runtimeTickMs - prior.runtimeTickMs);
      }
      this.frames.push({
        index: index,
        phase: endpoint ? 'endpoint' : pointer ? 'pointer' : index === 0 ? 'start' : 'progress',
        frameTimeNs: frameTimeNs,
        captureStartMs: start,
        captureEndMs: readerMotionNowMs(),
        observationPhase: endpoint ? 'after-endpoint-publication' :
          pointer ? 'after-pointer-publication' : 'before-runtime-publication',
        runtimeElapsedMs: elapsedMs,
        runtimeTickMs: runtimeTickMs,
        runtimeElapsedSource: endpoint ? 'runtime-tick-delta' : 'runtime-transition',
        runtimeDurationMs: state.transition?.durationMs ?? previous?.runtimeDurationMs ?? request.durationMs,
        visibilityProgress: visual.visibilityProgress,
        expansionProgress: visual.expansionProgress,
        runtimeLayoutOffsetVp: offsetY,
        runtimeEpoch: state.epoch,
        runtimeTicket: ticket,
        density: context.vp2px(1),
        content: { level: content.level, module: content.module, directoryTab: content.directoryTab, form: content.form },
        actors: actors,
        contentClip: contentClip,
        mountedContent: mountedContent,
        contentAdmitted: contentAdmitted,
        attachedContentIds: layoutInputs === undefined ? undefined : attachedContentIds,
        pointerWindowYVp: pointerWindowYVp,
        pointerStartWindowYVp: pointerStartWindowYVp,
        layoutInputs: layoutInputs,
        heldPointerId: layoutInputs === undefined ? undefined : state.heldPointerId,
        runtimeProgress: layoutInputs === undefined ? undefined : state.transition?.progress ?? request.transition?.targetProgress,
        continuationSlope: continuationSlope,
      });
    } catch (_) {
      this.droppedSamples += 1;
    }
  }

  finish(reason: 'completed' | 'interrupted' | 'unmounted', transitionId?: string): void {
    const request = this.request;
    if (transitionId !== undefined && transitionId !== request?.transitionId) return;
    const frames = this.frames;
    const droppedSamples = this.droppedSamples;
    this.resetRecording();
    if (reason === 'unmounted') {
      this.pendingExports.length = 0;
      this.cancelExport();
      return;
    }
    if (request === undefined || !ReaderUIVerificationProbe.enabled()) return;
    if (this.pendingExports.length >= MAX_EXPORTS) {
      ReaderUIVerificationProbe.emit('reading.control-motion', 'motion', {
        readingId: request.readingId, transitionId: request.transitionId, direction: request.direction,
        epoch: request.accepted.epoch, blockIndex: 0, blockCount: 1, finalBlock: true,
        frameStart: -1, frameEnd: -1, droppedSamples: frames.length + droppedSamples,
        endReason: 'export-overflow', frames: [],
      });
      return;
    }
    const last = frames.length > 0 ? frames[frames.length - 1] : undefined;
    const endReason = reason === 'completed' && last?.phase !== 'endpoint' ? 'endpoint-unavailable' : reason;
    const blockCount = Math.max(frames.length, 1);
    // Move the detached frames to one export. At most MAX_FRAMES intervals
    // (7.2 s) plus scheduler slack are allowed, without catch-up bursts.
    const trace: MotionExport = {
      readingId: request.readingId,
      transitionId: request.transitionId,
      direction: request.direction,
      target: request.target,
      origin: request.origin,
      epoch: request.accepted.epoch,
      frames: frames,
      blockCount: blockCount,
      droppedSamples: droppedSamples,
      endReason: endReason,
      deadlineMs: readerMotionNowMs() + (blockCount + (this.pendingExports.length + 1) * MAX_FRAMES) *
        EXPORT_BLOCK_INTERVAL_MS + EXPORT_SCHEDULER_SLACK_MS,
    };
    this.pendingExports.push(trace);
    this.startNextExport();
  }

  private startNextExport(): void {
    if (this.pendingExport !== undefined) return;
    const trace = this.pendingExports.shift();
    if (trace === undefined) return;
    this.pendingExport = trace;
    this.scheduleExportBlock(trace, 0);
  }

  private resetRecording(): void {
    this.request = undefined;
    this.frames = [];
    this.nextIndex = 0;
    this.droppedSamples = 0;
  }

  private cancelExport(): void {
    this.pendingExport = undefined;
    if (this.exportTimer >= 0) clearTimeout(this.exportTimer);
    this.exportTimer = -1;
  }

  private scheduleExportBlock(trace: MotionExport, blockIndex: number): void {
    this.exportTimer = setTimeout((): void => {
      if (this.pendingExport !== trace) return;
      this.exportTimer = -1;
      if (!ReaderUIVerificationProbe.enabled() || readerMotionNowMs() > trace.deadlineMs) {
        this.cancelExport();
        this.startNextExport();
        return;
      }
      const frame = trace.frames[blockIndex];
      ReaderUIVerificationProbe.emit('reading.control-motion', 'motion', {
        readingId: trace.readingId,
        transitionId: trace.transitionId,
        direction: trace.direction,
        epoch: trace.epoch,
        blockIndex: blockIndex,
        blockCount: trace.blockCount,
        finalBlock: blockIndex + 1 === trace.blockCount,
        frameStart: frame?.index ?? -1,
        frameEnd: frame?.index ?? -1,
        droppedSamples: trace.droppedSamples,
        endReason: trace.endReason,
        frames: frame === undefined ? [] : [frame],
        target: trace.target,
        origin: trace.origin,
      });
      if (blockIndex + 1 < trace.blockCount) this.scheduleExportBlock(trace, blockIndex + 1);
      else {
        this.pendingExport = undefined;
        this.startNextExport();
      }
    }, EXPORT_BLOCK_INTERVAL_MS);
  }
}

class ReaderControlFontVerificationPoint {
  readonly x: number;
  readonly y: number;
  constructor(x: number, y: number) {
    this.x = x;
    this.y = y;
  }
}

export class ReaderControlFontVerificationTrack {
  readonly id: string;
  readonly from: ReaderControlFontVerificationPoint;
  readonly to: ReaderControlFontVerificationPoint;

  constructor(id: string, fromX: number, fromY: number, toX: number, toY: number) {
    this.id = id;
    this.from = new ReaderControlFontVerificationPoint(fromX, fromY);
    this.to = new ReaderControlFontVerificationPoint(toX, toY);
  }
}

interface ReaderControlFontNativeSlot {
  id: string;
  mounted: boolean;
  uniqueId?: number;
  parentUniqueId?: number;
  windowOriginVp?: MotionPoint;
  zIndex?: number;
  inspectorSource?: string;
}

interface ReaderControlFontVerificationFrame {
  index: number;
  frameTimeNs: number;
  tickMs: number;
  endpoint: boolean;
  grid: ReaderControlFontNativeSlot;
  slots: ReaderControlFontNativeSlot[];
}

interface ReaderControlFontVerificationRun {
  generation: number;
  type: 'shift' | 'settle';
  fromTickMs: number;
  durationMs: number;
  order: string[];
  tracks: ReaderControlFontVerificationTrack[];
  frames: ReaderControlFontVerificationFrame[];
  omitted: number;
}

interface ReaderControlFontTraceResult {
  reason: 'completed' | 'interrupted';
  run: ReaderControlFontVerificationRun;
}

function fontNative(actor: MotionActor): ReaderControlFontNativeSlot {
  return { id: actor.id, mounted: actor.mounted, uniqueId: actor.uniqueId,
    parentUniqueId: actor.parentUniqueId, windowOriginVp: actor.windowOriginVp,
    zIndex: actor.zIndex, inspectorSource: actor.inspectorSource };
}

/** Captures the existing font clock and the native cells governed by it. */
export class ReaderControlVerificationFontTrace {
  private run: ReaderControlFontVerificationRun | undefined = undefined;

  begin(owner: ReaderControlVerificationSession | undefined, generation: number, type: 'shift' | 'settle',
    fromTickMs: number, durationMs: number, order: string[], tracks: ReaderControlFontVerificationTrack[]): void {
    this.finish(owner, 'interrupted');
    if (owner?.observing() !== true) return;
    this.run = { generation: generation, type: type, fromTickMs: fromTickMs, durationMs: durationMs,
      order: order, tracks: tracks, frames: [], omitted: 0 };
  }

  observe(owner: ReaderControlVerificationSession | undefined, context: UIContext, generation: number,
    frameTimeNs: number, tickMs: number, endpoint: boolean): void {
    const run = this.run;
    if (run === undefined || owner?.observing() !== true || run.generation !== generation) return;
    if (run.frames.length >= 40) { run.omitted += 1; return; }
    const grid = fontNative(readReaderControlNativeActor(context, 'reader-control-font-grid'));
    const slots = run.tracks.map((track: ReaderControlFontVerificationTrack): ReaderControlFontNativeSlot =>
      fontNative(readReaderControlNativeActor(context, track.id)));
    const frame: ReaderControlFontVerificationFrame = {
      index: run.frames.length, frameTimeNs: frameTimeNs, tickMs: tickMs,
      endpoint: endpoint, grid: grid, slots: slots,
    };
    run.frames.push(frame);
  }

  finish(owner: ReaderControlVerificationSession | undefined, reason: 'completed' | 'interrupted'): void {
    const run = this.run;
    this.run = undefined;
    if (run === undefined || owner?.observing() !== true) return;
    const result: ReaderControlFontTraceResult = { reason: reason, run: run };
    owner.effect('font-reorder', 'trace', result, 'motion');
  }
}

const ACTOR_IDS: string[] = ['reader-session-launch-proxy', 'reader-session-launch-source',
  'reader-session-launch-sharp', 'reader-session-launch-surface',
  'reader-session-launch-leading', 'reader-control-motion-dock', 'reader-control-motion-topbar',
  'reader-session-launch-blur']; // Negative observation for the retired blur actor.
const CAPSULE_MAX_FRAMES: number = 192;
const BLOCK_FRAMES: number = 2;
const BLOCK_INTERVAL_MS: number = 75;
const HANDOFF_FADE_MAX_FRAMES: number = 48;
const HANDOFF_FADE_MAX_ANCESTORS: number = 24;

interface ReaderControlCapsuleFadeFrame {
  observedMs: number;
  frameTimeNs?: number;
  stageId?: number;
  opacity?: number;
  quickId?: number;
  quickVisible?: boolean;
  receiverId?: number;
  receiverVisible?: boolean;
}

interface ReaderControlCapsuleFadeCapture {
  generation: number;
  readingId: string;
  moduleActorId: string;
  receiverActorId?: string;
  receiverInsideModule: boolean;
  start: ReaderControlCapsuleFadeFrame;
  frames: ReaderControlCapsuleFadeFrame[];
  frameLimitReached: boolean;
}

interface ReaderControlCapsuleFadeTrace {
  generation: number;
  source: string;
  quickActorId: string;
  receiverActorId?: string;
  start: ReaderControlCapsuleFadeFrame;
  frames: ReaderControlCapsuleFadeFrame[];
  endpoint: ReaderControlCapsuleFadeFrame;
  frameLimitReached: boolean;
}

interface ReaderControlCapsuleFrame {
  index: number;
  frameTimeNs: number;
  publishedTickMs: number;
  previousHostUpdateMs: number;
  callbackQueuedMs?: number;
  callbackEnteredMs?: number;
  nextAdvanceTickMs?: number;
  captureStartMs: number;
  captureEndMs: number;
  timeMs: number;
  phase: string;
  controlsPresented: boolean;
  sourceNeeded: boolean;
  actors: MotionActor[];
}

interface ReaderControlCapsuleCapture {
  generation: number;
  readingId: string;
  body: ReaderControlCapsuleFrame[];
  dropped: number;
  tickMs: number;
  hostUpdateMs: number;
  ttsTiming?: ReaderTtsCapsuleTiming;
}

interface ReaderControlCapsuleBlock {
  generation: number;
  blockCount: number;
  blockIndex: number;
  finalBlock: boolean;
  droppedSamples: number;
  endReason: string;
  frames: ReaderControlCapsuleFrame[];
}

interface ReaderControlCapsuleAdmission {
  generation: number;
  type: string;
  kind: string;
  source: ReaderControlLocation;
  sourceActorId: string;
  geometry: ReaderSessionLaunchGeometry;
  startTimeMs: number;
  reducedMotion: boolean;
  moduleVisit: number;
  viewportRevision: number;
}

interface ReaderControlCapsuleOwnerState {
  generation: number;
  type: string;
  kind: string;
  status: string;
  desiredPlaying: boolean;
  ownership: string;
  timeMs: number;
  cancelReason?: string;
  controlsPresented: boolean;
  sourceNeeded: boolean;
  tts?: ReaderControlCapsuleSpeechFacts;
  autoPageStatus?: string;
}

export interface ReaderControlCapsuleSpeechFacts {
  engine: 'system' | 'http';
  sessionGeneration: number;
  status: string;
  audioStarted: boolean;
  audioSession: 'inactive' | 'active';
  pauseReason?: string;
}

/** Reads controls and capsule actors during the existing reader launch. */
export class ReaderControlCapsuleVerification {
  private readonly owner: ReaderControlVerificationSession;
  private capture: ReaderControlCapsuleCapture | undefined = undefined;
  private fade: ReaderControlCapsuleFadeCapture | undefined = undefined;
  private lastSpeechAck: ReaderControlCapsuleOwnerState | undefined = undefined;

  constructor(owner: ReaderControlVerificationSession) { this.owner = owner; }

  begin(launch: ReaderSessionLaunchTransaction, source: ReaderControlLocation, reducedMotion: boolean): void {
    if (!this.owner.observing()) return;
    this.lastSpeechAck = undefined;
    const previousTiming = this.capture?.ttsTiming;
    const trace = launch.geometry.type === 'tts' || previousTiming !== undefined ? ReaderStartupTrace.currentTts() : undefined;
    if (previousTiming !== undefined) trace?.closeTtsCapsuleTiming(previousTiming);
    const ttsTiming = launch.geometry.type === 'tts' ? trace?.createTtsCapsuleTiming() : undefined;
    this.capture = { generation: launch.generation, readingId: this.owner.observationIdentity(),
      body: [], dropped: 0, tickMs: launch.startTimeMs, hostUpdateMs: readerMotionNowMs(), ttsTiming };
    const facts: ReaderControlCapsuleAdmission = {
      generation: launch.generation, type: launch.geometry.type, kind: launch.geometry.kind,
      source: source, sourceActorId: launch.geometry.sourceActorId, geometry: launch.geometry,
      startTimeMs: launch.startTimeMs, reducedMotion: reducedMotion,
      moduleVisit: launch.identity.moduleVisit, viewportRevision: launch.identity.viewportRevision,
    };
    this.owner.effect('capsule-launch', 'admitted', facts);
  }

  ttsTiming(generation?: number): ReaderTtsCapsuleTiming | undefined {
    const capture = this.capture;
    return capture?.ttsTiming !== undefined && capture.generation === generation &&
      capture.readingId === this.owner.observationIdentity() ? capture.ttsTiming : undefined;
  }

  queuedFrameTime(generation: number): number | undefined {
    return this.capture?.generation === generation ? readerMotionNowMs() : undefined;
  }

  read(context: UIContext, launch: ReaderSessionLaunchTransaction, frameTimeNs: number,
    callbackQueuedMs?: number, callbackEnteredMs?: number, nextAdvanceTickMs?: number): void {
    const capture = this.capture;
    if (!this.owner.observing() || capture === undefined || capture.generation !== launch.generation) return;
    if (capture.body.length >= CAPSULE_MAX_FRAMES) { capture.dropped += 1; return; }
    try {
      const sample = launch.sample;
      const captureStartMs = readerMotionNowMs();
      const actors = readReaderControlNativeActors(context, ACTOR_IDS);
      const captureEndMs = readerMotionNowMs();
      const frame: ReaderControlCapsuleFrame = { index: capture.body.length,
        frameTimeNs: frameTimeNs, publishedTickMs: capture.tickMs, timeMs: sample.timeMs,
        previousHostUpdateMs: capture.hostUpdateMs, callbackQueuedMs: callbackQueuedMs,
        callbackEnteredMs: callbackEnteredMs, nextAdvanceTickMs: nextAdvanceTickMs,
        captureStartMs: captureStartMs, captureEndMs: captureEndMs,
        phase: sample.phase, controlsPresented: sample.controlsPresented,
        sourceNeeded: sample.sourceNeeded, actors: actors };
      capture.body.push(frame);
    } catch (_) {
      capture.dropped += 1;
    }
  }

  update(launch: ReaderSessionLaunchTransaction, tickMs: number, before: ReaderSessionLaunchTransaction | undefined): void {
    const capture = this.capture;
    if (!this.owner.observing()) return;
    if (capture !== undefined && capture.generation === launch.generation) {
      capture.tickMs = tickMs;
      capture.hostUpdateMs = readerMotionNowMs();
    }
    if (before?.sample.controlsPresented === true && !launch.sample.controlsPresented) this.ownerState('panel-released', launch);
    if (before?.sample.sourceNeeded === true && !launch.sample.sourceNeeded) this.ownerState('source-released', launch);
    if (before?.sample.settled !== true && launch.sample.settled) this.ownerState('visual-settled', launch);
    if (before?.sample.finished !== true && launch.sample.finished) this.ownerState('timeline-finished', launch);
  }

  ownerState(phase: string, launch: ReaderSessionLaunchTransaction, tts?: ReaderControlCapsuleSpeechFacts,
    autoPageStatus?: string): void {
    if (!this.owner.observing()) return;
    const facts: ReaderControlCapsuleOwnerState = {
      generation: launch.generation, type: launch.geometry.type, kind: launch.geometry.kind,
      status: launch.businessStatus, desiredPlaying: launch.desiredPlaying, ownership: launch.ownership,
      timeMs: launch.sample.timeMs, cancelReason: launch.cancelReason,
      controlsPresented: launch.sample.controlsPresented, sourceNeeded: launch.sample.sourceNeeded,
      tts: tts, autoPageStatus: autoPageStatus,
    };
    if (phase === 'business-ack' && launch.geometry.type === 'tts') {
      const previous = this.lastSpeechAck;
      // The timeline emits its own milestones. Repeated slice progress with
      // the same speech facts must not advance the semantic capture sequence.
      if (previous !== undefined && previous.generation === facts.generation &&
        previous.status === facts.status && previous.desiredPlaying === facts.desiredPlaying &&
        previous.ownership === facts.ownership && previous.tts?.engine === tts?.engine &&
        previous.tts?.sessionGeneration === tts?.sessionGeneration && previous.tts?.status === tts?.status &&
        previous.tts?.audioStarted === tts?.audioStarted && previous.tts?.audioSession === tts?.audioSession &&
        previous.tts?.pauseReason === tts?.pauseReason) return;
      this.lastSpeechAck = facts;
    }
    this.owner.effect('capsule-launch', phase, facts);
  }

  /** Observe the exit animation independently of the completed launch flight. */
  beginHandoffFade(context: UIContext, launch: ReaderSessionLaunchTransaction): boolean {
    const kind = launch.geometry.kind;
    const full = kind === 'fullAutoPagePlayback' || kind === 'fullTtsPlayback';
    const quick = kind === 'quickAutoPage' || kind === 'quickTts';
    if (!this.owner.observing() || launch.cancelReason !== 'openControl' || launch.ownership !== 'exitPending' ||
      (!quick && !full)) return false;
    const moduleActorId = launch.geometry.type === 'tts' ? 'reader-control-module-tts' : 'reader-control-module-autoPage';
    const receiverActorId = full || (quick && !launch.sample.settled) ? launch.geometry.sourceActorId : undefined;
    this.fade = { generation: launch.generation, readingId: this.owner.observationIdentity(), moduleActorId: moduleActorId,
      receiverActorId: receiverActorId, receiverInsideModule: full,
      start: this.readFadeActors(context, moduleActorId, receiverActorId, full),
      frames: [], frameLimitReached: false };
    return true;
  }

  readHandoffFade(context: UIContext, generation: number, frameTimeNs: number): boolean {
    const fade = this.currentFade(generation);
    if (fade === undefined) return false;
    if (fade.frames.length >= HANDOFF_FADE_MAX_FRAMES) {
      fade.frameLimitReached = true;
      return false;
    }
    const frame = this.readFadeActors(context, fade.moduleActorId, fade.receiverActorId, fade.receiverInsideModule);
    frame.frameTimeNs = frameTimeNs;
    fade.frames.push(frame);
    return true;
  }

  finishHandoffFade(context: UIContext, generation: number): void {
    const fade = this.currentFade(generation);
    this.discardHandoffFade();
    if (fade === undefined) return;
    const trace: ReaderControlCapsuleFadeTrace = {
      generation: generation, source: 'FrameNode.getOpacity', quickActorId: fade.moduleActorId,
      receiverActorId: fade.receiverActorId, start: fade.start, frames: fade.frames,
      endpoint: this.readFadeActors(context, fade.moduleActorId, fade.receiverActorId, fade.receiverInsideModule),
      frameLimitReached: fade.frameLimitReached,
    };
    this.owner.effect('capsule-launch', 'handoff-fade', trace, 'motion');
  }

  discardHandoffFade(): void { this.fade = undefined; }

  private currentFade(generation: number): ReaderControlCapsuleFadeCapture | undefined {
    const fade = this.fade;
    return this.owner.observing() && fade?.generation === generation &&
      fade.readingId === this.owner.observationIdentity() ? fade : undefined;
  }

  private readFadeActorVisibility(actor: FrameNode, requiredAncestors: number[]): boolean | undefined {
    let node: FrameNode | null = actor;
    let matched = 0;
    let visible = true;
    // FrameNode opacity and visibility are local. Include the intermediate
    // nodes and require the exact content clip and dock on the same path.
    for (let depth = 0; node !== null && depth < HANDOFF_FADE_MAX_ANCESTORS; depth += 1) {
      if (node.isDisposed() || !node.isAttached()) return undefined;
      const opacity = node.getOpacity();
      const nodeVisible = node.isVisible();
      if (!Number.isFinite(opacity) || opacity < 0 || opacity > 1 || typeof nodeVisible !== 'boolean') return undefined;
      visible = visible && nodeVisible && opacity > 0;
      if (depth > 0 && node.getUniqueId() === requiredAncestors[matched]) {
        matched += 1;
        if (matched === requiredAncestors.length) return visible;
      }
      node = node.getParent();
    }
    return undefined;
  }

  private readFadeActors(context: UIContext, moduleActorId: string, receiverActorId: string | undefined,
    receiverInsideModule: boolean): ReaderControlCapsuleFadeFrame {
    const frame: ReaderControlCapsuleFadeFrame = { observedMs: readerMotionNowMs() };
    try {
      const stage = context.getAttachedFrameNodeById('reader-session-launch-fade-owner');
      if (stage !== null && !stage.isDisposed() && stage.isAttached()) {
        frame.stageId = stage.getUniqueId();
        frame.opacity = stage.getOpacity();
      }
      const module = context.getAttachedFrameNodeById(moduleActorId);
      const clip = context.getAttachedFrameNodeById('reader-control-motion-content-clip');
      const dock = context.getAttachedFrameNodeById('reader-control-motion-dock');
      const anchors: number[] | undefined = clip !== null && !clip.isDisposed() && clip.isAttached() &&
        dock !== null && !dock.isDisposed() && dock.isAttached() ? [clip.getUniqueId(), dock.getUniqueId()] : undefined;
      if (module !== null && !module.isDisposed() && module.isAttached()) {
        const moduleId = module.getUniqueId();
        frame.quickId = moduleId;
        if (anchors !== undefined) frame.quickVisible = this.readFadeActorVisibility(module, anchors);
      }
      if (receiverActorId !== undefined) {
        const receiver = context.getAttachedFrameNodeById(receiverActorId);
        if (receiver !== null && !receiver.isDisposed() && receiver.isAttached()) {
          frame.receiverId = receiver.getUniqueId();
          if (anchors !== undefined) {
            if (!receiverInsideModule) frame.receiverVisible = this.readFadeActorVisibility(receiver, anchors);
            else if (frame.quickId !== undefined) {
              frame.receiverVisible = this.readFadeActorVisibility(receiver, [frame.quickId, ...anchors]);
            }
          }
        }
      }
    } catch (_) {
      // Unavailable or partial native reads remain gaps in the observation.
    }
    return frame;
  }

  finish(generation: number, endReason: string): void {
    const capture = this.capture;
    if (capture === undefined || capture.generation !== generation) return;
    this.capture = undefined;
    const ttsTiming = capture.ttsTiming;
    if (ttsTiming !== undefined) ReaderStartupTrace.currentTts()?.closeTtsCapsuleTiming(ttsTiming);
    if (!this.owner.observing()) return;
    const blockCount = Math.max(1, Math.ceil(capture.body.length / BLOCK_FRAMES));
    const exportBlock = (index: number): void => {
      if (!this.owner.observing() || this.owner.observationIdentity() !== capture.readingId) return;
      if (index === 0 && endReason === 'visual-settled' && ttsTiming?.operationId !== undefined) {
        this.owner.effect('capsule-timing', 'first-start', {
          generation: capture.generation, operationId: ttsTiming.operationId, marks: ttsTiming.marks,
        }, 'motion');
      }
      const start = index * BLOCK_FRAMES;
      const block: ReaderControlCapsuleBlock = { generation: generation, blockCount: blockCount,
        blockIndex: index, finalBlock: index + 1 === blockCount, droppedSamples: capture.dropped,
        endReason: endReason, frames: capture.body.slice(start, start + BLOCK_FRAMES) };
      this.owner.effect('capsule-launch', 'frame-block', block, 'motion');
      if (index + 1 < blockCount) setTimeout((): void => exportBlock(index + 1), BLOCK_INTERVAL_MS);
    };
    setTimeout((): void => exportBlock(0), BLOCK_INTERVAL_MS);
  }
}
