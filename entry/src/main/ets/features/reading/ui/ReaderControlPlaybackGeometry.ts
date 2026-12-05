import {
  readerControlActor, readerControlLerp, readerControlUnit, sampleReaderControlActor,
  type ReaderControlActorFrame,
} from './ReaderControlActorGeometry.ts';
import type { ReaderControlForm } from './ReaderControlSessionState.ts';
import type { ReaderSessionMorphSourceKind } from './ReaderSessionMorphState.ts';

export interface ReaderControlAutoPageFrame {
  quickHeader: ReaderControlActorFrame;
  content: ReaderControlActorFrame;
  control: ReaderControlActorFrame;
  controlHeader: ReaderControlActorFrame;
  previous: ReaderControlActorFrame;
  toggle: ReaderControlActorFrame;
  playIcon: ReaderControlActorFrame;
  next: ReaderControlActorFrame;
  stop: ReaderControlActorFrame;
  stopLabel: ReaderControlActorFrame;
  timer: ReaderControlActorFrame;
  details: ReaderControlActorFrame;
  detailsHeader: ReaderControlActorFrame;
  speed: ReaderControlActorFrame;
  speedContent: ReaderControlAutoPageSpeedContentFrame;
  follow: ReaderControlActorFrame;
  back: ReaderControlActorFrame;
  contentHeight: number;
}

export interface ReaderControlAutoPageSpeedContentFrame {
  title: ReaderControlActorFrame;
  current: ReaderControlActorFrame;
  minus: ReaderControlActorFrame;
  plus: ReaderControlActorFrame;
  minimum: ReaderControlActorFrame;
  slider: ReaderControlActorFrame;
  maximum: ReaderControlActorFrame;
}

export interface ReaderControlAutoPageNaturalProfile {
  quick: ReaderControlAutoPageFrame;
  full: ReaderControlAutoPageFrame;
}

/** Quick is the live 736:48 +/- card, not a compressed Full range control.
 * Shared title/current actors move on the existing p. Full min/range/max and
 * Quick +/- are independent actors; fixed text slots never borrow rail space.
 * Full's empty Figma range frame is represented by the platform range widget.
 */
export function sampleReaderControlAutoPageSpeed(progress: number,
  width: number): ReaderControlAutoPageSpeedContentFrame {
  const p = readerControlUnit(progress);
  return {
    title: sampleReaderControlActor(readerControlActor(6, 0, Math.min(140, Math.max(0, width - 108)), 30),
      readerControlActor(11, 25, 80.56, 14), p),
    current: sampleReaderControlActor(readerControlActor(width - 66, 9.5, 30, 13),
      readerControlActor(99.56, 25, 25, 14), p),
    minus: readerControlActor(width - 94, readerControlLerp(3, 20, p), 24, 24, 1 - p),
    plus: readerControlActor(width - 32, readerControlLerp(3, 20, p), 24, 24, 1 - p),
    minimum: readerControlActor(128, readerControlLerp(9.5, 25.5, p), 17.3, 13, p),
    slider: readerControlActor(154.3, readerControlLerp(0, 10, p), Math.max(0, width - 197),
      readerControlLerp(32, 44, p), p),
    maximum: readerControlActor(width - 34.14, readerControlLerp(9.5, 25.5, p), 23.14, 13, p),
  };
}

export function sampleReaderControlAutoPage(progress: number,
  availableWidth: number, natural?: ReaderControlAutoPageNaturalProfile): ReaderControlAutoPageFrame {
  const p = readerControlUnit(progress);
  if (natural !== undefined) {
    const q = natural.quick;
    const f = natural.full;
    const speedContent: ReaderControlAutoPageSpeedContentFrame = {
      title: sampleReaderControlActor(q.speedContent.title, f.speedContent.title, p),
      current: sampleReaderControlActor(q.speedContent.current, f.speedContent.current, p),
      minus: sampleReaderControlActor(q.speedContent.minus, f.speedContent.minus, p),
      plus: sampleReaderControlActor(q.speedContent.plus, f.speedContent.plus, p),
      minimum: sampleReaderControlActor(q.speedContent.minimum, f.speedContent.minimum, p),
      slider: sampleReaderControlActor(q.speedContent.slider, f.speedContent.slider, p),
      maximum: sampleReaderControlActor(q.speedContent.maximum, f.speedContent.maximum, p) };
    return { quickHeader: sampleReaderControlActor(q.quickHeader, f.quickHeader, p),
      content: sampleReaderControlActor(q.content, f.content, p), control: sampleReaderControlActor(q.control, f.control, p),
      controlHeader: sampleReaderControlActor(q.controlHeader, f.controlHeader, p),
      previous: sampleReaderControlActor(q.previous, f.previous, p), toggle: sampleReaderControlActor(q.toggle, f.toggle, p),
      playIcon: sampleReaderControlActor(q.playIcon, f.playIcon, p), next: sampleReaderControlActor(q.next, f.next, p),
      stop: sampleReaderControlActor(q.stop, f.stop, p), stopLabel: sampleReaderControlActor(q.stopLabel, f.stopLabel, p),
      timer: sampleReaderControlActor(q.timer, f.timer, p), details: sampleReaderControlActor(q.details, f.details, p),
      detailsHeader: sampleReaderControlActor(q.detailsHeader, f.detailsHeader, p),
      speed: sampleReaderControlActor(q.speed, f.speed, p), speedContent: speedContent,
      follow: sampleReaderControlActor(q.follow, f.follow, p), back: sampleReaderControlActor(q.back, f.back, p),
      contentHeight: readerControlLerp(q.contentHeight, f.contentHeight, p) };
  }
  const widthDelta = availableWidth - readerControlLerp(286, 338, p);
  // AutoPage's Figma ContentViewport sits at sheet y58 throughout, while the
  // common Stage viewport follows 29 -> 57. Compensate the local origin, not
  // the shared clock or shell. Full content x25 - Stage x13 = 12.
  const content = readerControlActor(12, readerControlLerp(40, 12, p),
    Math.max(0, readerControlLerp(264, 314, p) + widthDelta), 435.173);
  const speed = sampleReaderControlActor(readerControlActor(-1.45, -175.2324, 264 + widthDelta, 32),
    readerControlActor(4, 33.3906, 306 + widthDelta, 64), p);
  const previous = sampleReaderControlActor(readerControlActor(3.3, -4.841, 62, 52),
    readerControlActor(9.75, 5, 72, 52), p);
  const toggle = sampleReaderControlActor(readerControlActor(110.5501875, -2.341, 32, 32),
    readerControlActor(105.4921875, 5, 95, 52), p);
  const next = sampleReaderControlActor(readerControlActor(187.85, -4.841, 62, 52),
    readerControlActor(224.25, 5, 72, 52), p);
  next.x += widthDelta; toggle.x += widthDelta / 2;
  return {
    // The original Quick header is a 24vp row above playback. The user removed
    // its Back button, not the row; keep a named module/status header there.
    quickHeader: readerControlActor(content.x, readerControlLerp(12, 26, p), content.width, 24, 1 - p),
    content: content,
    control: readerControlActor(0, 0, content.width, 104.391),
    controlHeader: readerControlActor(4, readerControlLerp(24, 10, p), Math.max(0, content.width - 8), 14.3906, p),
    previous: previous, toggle: toggle, next: next,
    // Exact node 1939:801 (round playback icon), NOT the static 1939:803 label.
    playIcon: sampleReaderControlActor(readerControlActor(0.0001875, 0, 32, 32),
      readerControlActor(31.4921875, 2.5, 32, 32), p),
    stop: readerControlActor(readerControlLerp(155.55025, 188.65625, p) + widthDelta / 2,
      readerControlLerp(5.659, 15.5, p), 24, 24),
    stopLabel: readerControlActor(readerControlLerp(158.55025, 191.65625, p) + widthDelta / 2,
      readerControlLerp(34.159, 44, p), 18, 9),
    timer: readerControlActor(0, readerControlLerp(126.391, 104.391, p), content.width, 181.391, p),
    details: readerControlActor(0, 285.782, content.width, 149.391),
    detailsHeader: readerControlActor(4, readerControlLerp(29, 11, p), Math.max(0, content.width - 8), 14.3906, p),
    speed: speed,
    speedContent: sampleReaderControlAutoPageSpeed(p, speed.width),
    follow: readerControlActor(4, readerControlLerp(121.3906, 103.3906, p),
      Math.max(0, content.width - 8), 36, p),
    back: readerControlActor(10.44, readerControlLerp(12, 26, p), 58, 24, 1 - p),
    contentHeight: Math.max(190, content.y + content.height + 12),
  };
}

/** Identity is a semantic form supplied by the Session, never p>=0.5. */
export function readerControlPlaybackSourceKind(module: 'tts' | 'autoPage',
  form: ReaderControlForm): ReaderSessionMorphSourceKind {
  if (module === 'tts') return form === 'quick' ? 'quickTts' : 'fullTtsPlayback';
  return form === 'quick' ? 'quickAutoPage' : 'fullAutoPagePlayback';
}

export interface ReaderControlPlaybackMeasuredRect {
  left: number; top: number; width: number; height: number;
}

/** Missing native measurements stay missing. Never invent a capsule source. */
export function readerControlPlaybackMeasuredSource(form: ReaderControlForm,
  quick: ReaderControlPlaybackMeasuredRect | undefined,
  full: ReaderControlPlaybackMeasuredRect | undefined): ReaderControlPlaybackMeasuredRect | undefined {
  const measured = form === 'quick' ? quick : full;
  if (measured === undefined || !Number.isFinite(measured.left) || !Number.isFinite(measured.top) ||
    !Number.isFinite(measured.width) || !Number.isFinite(measured.height) ||
    measured.width <= 0 || measured.height <= 0) return undefined;
  return measured;
}
