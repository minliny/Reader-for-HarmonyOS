export const READER_TRANSITION_SAMPLE_MS = 400;
export const READER_LAUNCH_TRANSITION_SAMPLE_MS = 700;
const TOLERANCE_VP = 2;
const MIN_ROUTE_MOTION_VP = 12;
const MIN_LAUNCH_MOTION_VP = 12;
const MAX_SAMPLE_WINDOW_MS = 1200;
const HIGH_VISIBILITY = .5;

export const READER_LAUNCH_PROXY = 'reader-session-launch-proxy';
export const READER_LAUNCH_SURFACE = 'reader-session-launch-surface';
export const READER_LAUNCH_SOURCE = 'reader-session-launch-source';
export const READER_LAUNCH_SHARP = 'reader-session-launch-sharp';
const READER_LAUNCH_AUTO_PAGE_GLYPH = 'reader-session-launch-auto-page-playback-glyph';
const READER_LAUNCH_TTS_GLYPH = 'reader-session-launch-tts-playback-glyph';

export function readerLaunchPlaybackGlyphId(action: string): string {
  return action === 'autoPage' ? READER_LAUNCH_AUTO_PAGE_GLYPH : action === 'tts' ? READER_LAUNCH_TTS_GLYPH : '';
}

export const READER_LAUNCH_LEADING = 'reader-session-launch-leading';
export const READER_LAUNCH_LEADING_ICON = 'reader-session-launch-leading-icon';
export const READER_LAUNCH_LEADING_LABEL = 'reader-session-launch-leading-label';
export const READER_LAUNCH_PAUSE = 'reader-session-launch-pause';
export const READER_LAUNCH_SHARP_SCALE = 'readerTransitionLaunchSharpScale';
export const READER_LAUNCH_SOURCE_CLIP = 'readerTransitionLaunchSourceClip';

export interface ReaderLaunchSourceClip {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface ReaderLaunchMotionBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ReaderLaunchMotionGeometry {
  source: ReaderLaunchMotionBounds;
  dot: ReaderLaunchMotionBounds;
  /** Required for a quick launch. Full-panel playback has no three-row group. */
  sourceGroup?: ReaderLaunchMotionBounds;
}

export function readerLaunchSourceGroupId(sourceActorId: string): string | undefined {
  if (sourceActorId === 'reader-session-morph-quickAutoPage') return 'reader-control-auto-page-content-group';
  if (sourceActorId === 'reader-session-morph-quickTts') return 'reader-control-tts-content-group';
  return undefined;
}

function validSourceGroup(group: ReaderLaunchMotionBounds | undefined): boolean {
  return group !== undefined && group !== null && group.width > 0 && group.height > 0 &&
    [group.x, group.y, group.width, group.height].every(Number.isFinite);
}

export function readerTransitionLaunchNodes(sourceActorId: string): string[] {
  return [sourceActorId, READER_LAUNCH_PROXY, READER_LAUNCH_SURFACE, READER_LAUNCH_SOURCE, READER_LAUNCH_SHARP,
    READER_LAUNCH_AUTO_PAGE_GLYPH, READER_LAUNCH_TTS_GLYPH, READER_LAUNCH_LEADING, READER_LAUNCH_LEADING_ICON,
    READER_LAUNCH_LEADING_LABEL, READER_LAUNCH_PAUSE];
}

export type ReaderTransitionKind = 'surface' | 'route' | 'launch' | 'chapter';
export type ReaderTransitionAxis = 'x' | 'y' | 'none';
export type ReaderTransitionRule = 'T1' | 'T2' | 'T3' | 'T4';

export interface ReaderTransitionObservation {
  kind: ReaderTransitionKind;
  action: string;
  subject: string;
  scope: string;
  nodes: string[];
  axis?: ReaderTransitionAxis;
  staticMotion?: boolean;
  /** The retained capsule can fade next to the restored card after a handoff. */
  launchHandoff?: boolean;
  /** Measured control bounds and the resting capsule's dot, before playback starts. */
  launchGeometry?: ReaderLaunchMotionGeometry;
  /** Native rest position captured before an edge preview changes that actor. */
  routeOriginX?: number;
  firstChildBounds?: boolean;
  /** Use layout anchors where the dialog card has a decorative scale transform. */
  layoutBounds?: boolean;
  /** Prefix of nodes reserved for real body geometry; the final node is loading. */
  chapterBodyCount?: number;
  /** Deferred presentation samples the mounted origin before submitting its replacement. */
  originChapterIndex?: number;
  targetChapterIndex?: number;
  /** Custom bounded observation window in ms; defaults to 700ms for launch transitions and 400ms otherwise. */
  sampleWindowMs?: number;
}

export function resolveTransitionSampleWindowMs(input: ReaderTransitionObservation): number {
  const fallback = input.kind === 'launch' ? READER_LAUNCH_TRANSITION_SAMPLE_MS : READER_TRANSITION_SAMPLE_MS;
  const requested = input.sampleWindowMs;
  if (requested === undefined || !Number.isFinite(requested) || requested <= 0) return fallback;
  return Math.max(READER_TRANSITION_SAMPLE_MS, Math.min(MAX_SAMPLE_WINDOW_MS, Math.round(requested)));
}

export interface ReaderTransitionNode {
  id: string;
  nativeId: number;
  x: number;
  y: number;
  width: number;
  height: number;
  opacity: number;
  visible: boolean;
  /** For reading roots, the scan must resolve a genuinely visible native text or image. */
  bodyVisible?: boolean;
  bodyAnchorId?: number;
  bodyAnchorY?: number;
  chapterIndex?: number;
}

export interface ReaderTransitionFrame {
  atMs: number;
  nodes: ReaderTransitionNode[];
  unreadableIds: string[];
}

export interface ReaderTransitionViolation {
  rule: ReaderTransitionRule;
  code: string;
  frame: number;
}

export interface ReaderTransitionEvaluation {
  observedRules: ReaderTransitionRule[];
  violations: ReaderTransitionViolation[];
  missing: string[];
}

function node(frame: ReaderTransitionFrame, id: string): ReaderTransitionNode | undefined {
  return frame.nodes.find((candidate: ReaderTransitionNode): boolean => candidate.id === id);
}

function excessive(value: number, reference: number): boolean { return Math.abs(value - reference) > TOLERANCE_VP; }

function anchorJump(first: ReaderTransitionNode, next: ReaderTransitionNode, axis: ReaderTransitionAxis): boolean {
  return (axis !== 'x' && excessive(first.x, next.x)) || (axis !== 'y' && excessive(first.y, next.y)) ||
    excessive(first.width, next.width) || excessive(first.height, next.height);
}

/** T1 compares against the first actual bounds, so several adjacent small jumps cannot evade the gate. */
function surfaceRule(input: ReaderTransitionObservation, frames: ReaderTransitionFrame[],
  result: ReaderTransitionEvaluation): boolean {
  for (const id of input.nodes) {
    let first: ReaderTransitionNode | undefined;
    let samples = 0;
    let visibleSamples = 0;
    let retired = false;
    for (let index = 0; index < frames.length; index += 1) {
      const current = node(frames[index], id);
      if (current === undefined || current.width <= 0 || current.height <= 0) {
        retired = first !== undefined;
        continue;
      }
      samples += 1;
      if (current.visible && current.opacity > 0) visibleSamples += 1;
      if (first === undefined) first = current;
      else if (retired) {
        result.violations.push({ rule: 'T1', code: 'surface-anchor-remounted', frame: index });
        return true;
      }
      else if (anchorJump(first, current, input.axis ?? 'none')) {
        result.violations.push({ rule: 'T1', code: 'stationary-anchor-shift', frame: index });
        return true;
      }
    }
    if (samples >= 2 && visibleSamples === 0) {
      result.violations.push({ rule: 'T1', code: 'surface-never-visible', frame: frames.length - 1 });
      return true;
    }
    if (samples < 2 || visibleSamples < 2) return false;
  }
  return input.nodes.length > 0;
}

function routeRule(input: ReaderTransitionObservation, frames: ReaderTransitionFrame[],
  result: ReaderTransitionEvaluation, completed: boolean): boolean {
  let first: number | undefined;
  let last: number | undefined;
  let furthest: number | undefined;
  let lastFrame = 0;
  let samples = 0;
  const rightward = input.action === 'pop' || input.action === 'preview';
  for (let index = 0; index < frames.length; index += 1) {
    const actor = node(frames[index], input.nodes[0]);
    if (actor === undefined || actor.width <= 0 || actor.height <= 0) continue;
    const x = actor.x;
    const signed = rightward ? x : -x;
    samples += 1;
    if (first === undefined) first = x;
    const reversal = input.staticMotion === true ? excessive(x, first) : input.action === 'preview' ?
      input.routeOriginX !== undefined && x < input.routeOriginX - TOLERANCE_VP :
      furthest !== undefined && signed < furthest - TOLERANCE_VP;
    if (reversal) {
      result.violations.push({ rule: 'T2', code: 'route-direction-reversed', frame: index });
      return true;
    }
    furthest = Math.max(furthest ?? signed, signed);
    last = x;
    lastFrame = index;
  }
  if (samples < 2 || first === undefined || last === undefined || furthest === undefined) return false;
  if (input.action === 'cancel' && input.routeOriginX !== undefined && excessive(last, input.routeOriginX)) {
    if (!completed) return false;
    result.violations.push({ rule: 'T2', code: 'route-cancel-rest-position', frame: lastFrame });
    return true;
  }
  if (input.action === 'preview' && input.routeOriginX === undefined) return false;
  if (input.action === 'cancel' && input.routeOriginX === undefined) return false;
  return input.staticMotion === true || furthest - (rightward ? first : -first) >= MIN_ROUTE_MOTION_VP ||
    (input.action === 'preview' && input.routeOriginX !== undefined && furthest - input.routeOriginX >= MIN_ROUTE_MOTION_VP);
}

function launchRule(input: ReaderTransitionObservation, frames: ReaderTransitionFrame[],
  result: ReaderTransitionEvaluation): boolean {
  let proxyFrames = 0;
  let lastProxyFrame = 0;
  let firstProxy: ReaderTransitionNode | undefined;
  let minWidth = Number.POSITIVE_INFINITY;
  let maxWidth = 0;
  let minHeight = Number.POSITIVE_INFINITY;
  let maxHeight = 0;
  let maxTravelVp = 0;
  let sawProxy = false;
  let expanded = false;
  let previousProxyWidth = 0;
  let sawSharp = false;
  let sawLeadingIcon = false;
  let sawLeadingLabel = false;
  let sawPause = false;
  let sawRestoredSource = false;
  for (let index = 0; index < frames.length; index += 1) {
    const frame = frames[index];
    if (frame.nodes.length === 0) {
      result.violations.push({ rule: 'T3', code: 'launch-frame-empty', frame: index });
      return true;
    }
    const live = node(frame, input.nodes[0]);
    const proxy = node(frame, READER_LAUNCH_PROXY);
    const sharp = node(frame, READER_LAUNCH_SHARP);
    const leadingIcon = node(frame, READER_LAUNCH_LEADING_ICON);
    const leadingLabel = node(frame, READER_LAUNCH_LEADING_LABEL);
    const pause = node(frame, READER_LAUNCH_PAUSE);
    if (proxy?.visible === true) {
      if (sawProxy && previousProxyWidth > 0 && proxy.width > previousProxyWidth + TOLERANCE_VP) expanded = true;
      sawProxy = true;
      previousProxyWidth = proxy.width;
      proxyFrames += 1;
      lastProxyFrame = index;
      minWidth = Math.min(minWidth, proxy.width);
      maxWidth = Math.max(maxWidth, proxy.width);
      minHeight = Math.min(minHeight, proxy.height);
      maxHeight = Math.max(maxHeight, proxy.height);
      if (firstProxy === undefined) {
        firstProxy = proxy;
      } else {
        const dx = proxy.x - firstProxy.x;
        const dy = proxy.y - firstProxy.y;
        maxTravelVp = Math.max(maxTravelVp, Math.sqrt(dx * dx + dy * dy));
      }
    } else if (sawProxy && !expanded && input.launchHandoff !== true && input.staticMotion !== true) {
      result.violations.push({ rule: 'T3', code: 'launch-proxy-dropped', frame: index });
      return true;
    }
    if (live?.visible === true && proxyFrames > 0) sawRestoredSource = true;
    sawSharp = sawSharp || sharp?.visible === true;
    sawLeadingIcon = sawLeadingIcon || isLaunchInkPainted(leadingIcon);
    sawLeadingLabel = sawLeadingLabel || isLaunchInkPainted(leadingLabel);
    sawPause = sawPause || isLaunchInkPainted(pause);
    // During a return, the canonical capsule may fade while the card is
    // restored. A visible source shell or sharp content still duplicates it.
    const proxyShowsSource = input.launchHandoff !== true ||
      sharp?.visible === true || node(frame, READER_LAUNCH_SOURCE)?.visible === true;
    if (live?.visible === true && proxy?.visible === true && proxyShowsSource) {
      result.violations.push({ rule: 'T3', code: 'source-and-proxy-visible', frame: index });
      return true;
    }
    if (sharp?.visible === true && sharp.opacity >= HIGH_VISIBILITY &&
      (highVisibilityOverlap(sharp, leadingIcon) || highVisibilityOverlap(sharp, leadingLabel) || highVisibilityOverlap(sharp, pause))) {
      result.violations.push({ rule: 'T3', code: 'sharp-and-capsule-content-overlap', frame: index });
      return true;
    }
  }
  const hasRequiredActors = proxyFrames >= 2 && (input.launchHandoff === true ? sawRestoredSource :
    sawLeadingIcon && sawLeadingLabel && sawPause && (input.staticMotion === true || sawSharp));
  if (input.staticMotion !== true && input.launchHandoff !== true && proxyFrames >= 2) {
    const widthSpan = maxWidth - minWidth;
    const heightSpan = maxHeight - minHeight;
    if (maxTravelVp <= TOLERANCE_VP && widthSpan <= TOLERANCE_VP && heightSpan <= TOLERANCE_VP) {
      result.violations.push({ rule: 'T3', code: 'launch-proxy-stationary', frame: lastProxyFrame });
      return true;
    }
    if (maxTravelVp < MIN_LAUNCH_MOTION_VP && widthSpan < MIN_LAUNCH_MOTION_VP && heightSpan < MIN_LAUNCH_MOTION_VP) {
      result.violations.push({ rule: 'T3', code: 'launch-proxy-insufficient-motion', frame: lastProxyFrame });
      return true;
    }
  }
  return hasRequiredActors && (input.staticMotion === true || input.launchHandoff === true ||
    launchFlightRule(input.launchGeometry, readerLaunchPlaybackGlyphId(input.action), frames, result));
}

function sameLaunchBounds(actor: ReaderLaunchMotionBounds, expected: ReaderLaunchMotionBounds): boolean {
  return !excessive(actor.x, expected.x) && !excessive(actor.y, expected.y) &&
    !excessive(actor.width, expected.width) && !excessive(actor.height, expected.height);
}

function isLaunchInkPainted(actor: ReaderTransitionNode | undefined): actor is ReaderTransitionNode {
  return actor?.visible === true && actor.opacity >= HIGH_VISIBILITY && actor.opacity <= 1 && actor.width > 0 && actor.height > 0;
}

function launchFlightRule(geometry: ReaderLaunchMotionGeometry | undefined, playbackGlyphId: string,
  frames: ReaderTransitionFrame[], result: ReaderTransitionEvaluation): boolean {
  if (geometry === undefined) return false;
  let previous: ReaderTransitionNode | undefined;
  let firstMovingGlyph: ReaderTransitionNode | undefined;
  let firstMovingGlyphAtMs = 0;
  let sawMovingGlyph = false;
  let arrived = false;
  let expanded = false;
  let sawPaintedDot = false;
  let sawPaintedCapsule = false;
  let sawProxyStart = false;
  const targetRight = geometry.dot.x + geometry.dot.width;
  const hasValidSourceGroup = validSourceGroup(geometry.sourceGroup);
  if (hasValidSourceGroup &&
    (sameLaunchBounds(geometry.source, geometry.sourceGroup!) ||
      geometry.source.height >= geometry.sourceGroup!.height * 0.9)) {
    result.violations.push({ rule: 'T3', code: 'launch-source-is-full-group', frame: 0 });
    return true;
  }
  for (let index = 0; index < frames.length; index += 1) {
    const frame = frames[index];
    const proxy = node(frame, READER_LAUNCH_PROXY);
    if (proxy?.visible !== true) {
      if (sawProxyStart && !expanded) {
        result.violations.push({ rule: 'T3', code: 'launch-proxy-dropped', frame: index });
        return true;
      }
      continue;
    }
    sawProxyStart = true;
    if (previous === undefined && hasValidSourceGroup &&
      (sameLaunchBounds(proxy, geometry.sourceGroup!) || proxy.height >= geometry.sourceGroup!.height * 0.9)) {
      result.violations.push({ rule: 'T3', code: 'launch-source-is-full-group', frame: index });
      return true;
    }
    if (previous === undefined && !sameLaunchBounds(proxy, geometry.source)) {
      result.violations.push({ rule: 'T3', code: 'launch-proxy-wrong-origin', frame: index });
      return true;
    }
    const surface = node(frame, READER_LAUNCH_SURFACE);
    if (node(frame, READER_LAUNCH_SOURCE)?.visible === true) {
      result.violations.push({ rule: 'T3', code: 'launch-playback-card-visible', frame: index });
      return true;
    }
    if (!arrived && surface?.visible === true &&
      (surface.width > geometry.dot.width + TOLERANCE_VP || surface.height > geometry.dot.height + TOLERANCE_VP)) {
      const docked = sameLaunchBounds(surface, proxy) && !excessive(proxy.x + proxy.width, targetRight) &&
        !excessive(proxy.y, geometry.dot.y) && !excessive(proxy.height, geometry.dot.height);
      result.violations.push({ rule: 'T3', frame: index,
        code: docked ? 'launch-expansion-without-observed-dot' : 'launch-playback-card-visible' });
      return true;
    }
    if (!arrived &&
      (node(frame, READER_LAUNCH_LEADING_ICON)?.visible === true ||
        node(frame, READER_LAUNCH_LEADING_LABEL)?.visible === true || node(frame, READER_LAUNCH_PAUSE)?.visible === true)) {
      result.violations.push({ rule: 'T3', code: 'launch-capsule-content-before-dot', frame: index });
      return true;
    }
    if (sameLaunchBounds(proxy, geometry.dot)) {
      arrived = true;
      if (isLaunchInkPainted(surface) && sameLaunchBounds(surface, geometry.dot)) sawPaintedDot = true;
    }
    if (previous !== undefined && proxy.width > previous.width + TOLERANCE_VP) {
      if (!arrived) {
        result.violations.push({ rule: 'T3', code: 'launch-expanded-before-dot', frame: index });
        return true;
      }
      if (excessive(proxy.x + proxy.width, targetRight)) {
        result.violations.push({ rule: 'T3', code: 'launch-expansion-anchor-shift', frame: index });
        return true;
      }
      expanded = true;
    }
    if (expanded && isLaunchInkPainted(surface) && sameLaunchBounds(surface, proxy)) sawPaintedCapsule = true;
    const glyph = node(frame, playbackGlyphId);
    if (!arrived && !sawMovingGlyph && node(frame, READER_LAUNCH_SHARP)?.visible === true &&
      isLaunchInkPainted(glyph) && highVisibilityOverlap(proxy, glyph) &&
      (excessive(proxy.x, geometry.source.x) || excessive(proxy.y, geometry.source.y)) &&
      (proxy.width < geometry.source.width - TOLERANCE_VP || proxy.height < geometry.source.height - TOLERANCE_VP)) {
      if (firstMovingGlyph === undefined) {
        firstMovingGlyph = glyph;
        firstMovingGlyphAtMs = frame.atMs;
      } else if (glyph.nativeId === firstMovingGlyph.nativeId && frame.atMs > firstMovingGlyphAtMs &&
        (excessive(glyph.x, firstMovingGlyph.x) || excessive(glyph.y, firstMovingGlyph.y)) &&
        (glyph.width < firstMovingGlyph.width - TOLERANCE_VP || glyph.height < firstMovingGlyph.height - TOLERANCE_VP)) {
        sawMovingGlyph = true;
      }
    }
    previous = proxy;
  }
  return sawMovingGlyph && arrived && expanded && sawPaintedDot && sawPaintedCapsule;
}

function highVisibilityOverlap(sharp: ReaderTransitionNode, actor?: ReaderTransitionNode): boolean {
  return actor?.visible === true && actor.opacity >= HIGH_VISIBILITY &&
    Math.min(sharp.x + sharp.width, actor.x + actor.width) > Math.max(sharp.x, actor.x) &&
    Math.min(sharp.y + sharp.height, actor.y + actor.height) > Math.max(sharp.y, actor.y);
}

function chapterRule(input: ReaderTransitionObservation, frames: ReaderTransitionFrame[],
  result: ReaderTransitionEvaluation): boolean {
  const bodyCount = input.chapterBodyCount ?? 0;
  if (bodyCount < 1 || input.nodes.length !== bodyCount + 1) return false;
  const baseline = new Map<string, ReaderTransitionNode>();
  const anchors = new Map<number, number>();
  let witnessedBody = false;
  let witnessedOrigin = input.originChapterIndex === undefined;
  let witnessedTarget = input.targetChapterIndex === undefined;
  let sawTarget = false;
  for (let index = 0; index < frames.length; index += 1) {
    const frame = frames[index];
    if (node(frame, input.nodes[bodyCount])?.visible === true) {
      result.violations.push({ rule: 'T4', code: 'cached-chapter-loading-visible', frame: index });
      return true;
    }
    const bodyNodes = input.nodes.slice(0, bodyCount).map((id: string): ReaderTransitionNode | undefined => node(frame, id));
    if (bodyNodes.some((body: ReaderTransitionNode | undefined): boolean => body?.visible === true && body.bodyVisible === undefined))
      return false;
    const visibleBody = bodyNodes.find((body: ReaderTransitionNode | undefined): boolean => body?.visible === true && body.bodyVisible === true);
    if (visibleBody === undefined) {
      result.violations.push({ rule: 'T4', code: 'chapter-body-blank', frame: index });
      return true;
    }
    witnessedBody = true;
    for (const body of bodyNodes) {
      if (body?.visible !== true || body.bodyVisible !== true) continue;
      if (index === 0 && body.chapterIndex === input.originChapterIndex) witnessedOrigin = true;
      if (index > 0 && witnessedOrigin && input.originChapterIndex !== undefined &&
        input.targetChapterIndex !== undefined && body.chapterIndex !== undefined) {
        if (body.chapterIndex !== input.originChapterIndex && body.chapterIndex !== input.targetChapterIndex) {
          result.violations.push({ rule: 'T4', code: 'unexpected-intermediate-chapter', frame: index });
          return true;
        }
        if (sawTarget && body.chapterIndex === input.originChapterIndex) {
          result.violations.push({ rule: 'T4', code: 'chapter-reverted-to-origin', frame: index });
          return true;
        }
      }
      if ((input.originChapterIndex === undefined || index > 0) && body.chapterIndex === input.targetChapterIndex) {
        witnessedTarget = true;
        sawTarget = true;
      }
      const identity = body.id;
      const initial = baseline.get(identity);
      if (initial === undefined) baseline.set(identity, body);
      else if (excessive(initial.y, body.y)) {
        result.violations.push({ rule: 'T4', code: 'chapter-body-vertical-shift', frame: index });
        return true;
      }
      if (body.bodyAnchorId === undefined || body.bodyAnchorY === undefined) continue;
      const anchorY = anchors.get(body.bodyAnchorId);
      if (anchorY === undefined) anchors.set(body.bodyAnchorId, body.bodyAnchorY);
      else if (excessive(anchorY, body.bodyAnchorY)) {
        result.violations.push({ rule: 'T4', code: 'chapter-first-line-vertical-shift', frame: index });
        return true;
      }
    }
  }
  return witnessedBody && witnessedOrigin && witnessedTarget;
}

export function evaluateTransitionInvariants(input: ReaderTransitionObservation, frames: ReaderTransitionFrame[],
  completed: boolean = true): ReaderTransitionEvaluation {
  const result: ReaderTransitionEvaluation = { observedRules: [], violations: [], missing: [] };
  const rule: ReaderTransitionRule = input.kind === 'surface' ? 'T1' : input.kind === 'route' ? 'T2' :
    input.kind === 'launch' ? 'T3' : 'T4';
  if (frames.length < 2) { result.missing.push(rule + ':too-few-frames'); return result; }
  const hasUnreadable = frames.some((frame: ReaderTransitionFrame): boolean => frame.unreadableIds.length > 0);
  const observed = input.kind === 'surface' ? surfaceRule(input, frames, result) : input.kind === 'route' ?
    routeRule(input, frames, result, completed) : input.kind === 'launch' ? launchRule(input, frames, result) : chapterRule(input, frames, result);
  if (input.kind === 'launch' && !input.staticMotion && !input.launchHandoff &&
    readerLaunchSourceGroupId(input.nodes[0]) !== undefined && !validSourceGroup(input.launchGeometry?.sourceGroup)) {
    result.missing.push('T3:launch-source-group-unobserved');
  } else if (observed && (!hasUnreadable || result.violations.length > 0)) result.observedRules.push(rule);
  else result.missing.push(rule + (hasUnreadable ? ':native-frame-unreadable' : ':required-actor-unobserved'));
  return result;
}
