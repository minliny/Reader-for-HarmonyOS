import type { UIContext } from '@ohos.arkui.UIContext';
import type { ReaderControlForm } from './ReaderControlSessionState';
import {
  advanceReaderControlMorphScroll,
  observeReaderControlMorphScroll,
  readerControlMorphScrollTranslation,
  sampleReaderControlMorphScrollPath,
  type ReaderControlMorphScrollPath,
  type ReaderControlMorphScrollState,
} from './ReaderControlMorphScroll';
import {
  readerControlExtentFits,
  type ReaderControlCandidateWidths,
  type ReaderControlModuleMeasurer,
  type ReaderControlModuleMinimum,
} from './ReaderLayoutGeometry';
import {
  readerControlMotionClipPath,
  readerControlMotionClipRects,
  readerControlMotionOutlineOpacity,
} from './ReaderControlMotionPresentation';
import {
  readerControlPlaybackMeasuredSource,
  readerControlTtsTimerVisibleRects,
  sampleReaderControlTts,
  type ReaderControlPlaybackMeasuredRect,
  type ReaderControlTtsFrame,
} from './ReaderControlPlaybackGeometry';
import type {
  ReaderControlPlaybackProfileData,
  ReaderControlPlaybackProfileReader,
} from './ReaderControlPlaybackProfile';
import {
  measureReaderTtsMinimum,
  type ReaderTtsMinimumFacts,
  type ReaderTtsMinimumProfile,
} from './ReaderControlTtsMinimum';
import type { ReaderControlTtsSection } from './ReaderControlTtsModifiers';
import {
  READER_TTS_RATE_MIN,
  READER_TTS_RATE_STEP_SCALE,
  type ReaderTtsTimerMode,
} from '../application/ReaderTtsState';
import { READER_ISLAND_C1_STRIP_HEIGHT } from './ReaderIslandRefinedControls';

export interface ReaderTtsMorphScrollStep {
  scrollMotion: ReaderControlMorphScrollState;
  minimumQuickScrollOffset: number;
  minimumScrollPath: ReaderControlMorphScrollPath | undefined;
  targetOffset: number | undefined;
  shouldCallDidScroll: boolean;
}

export function stepTtsMorphScroll(
  offset: number | undefined,
  p: number,
  motionProgress: number,
  currentInputEnabled: boolean,
  quickMinimumScrollPresentation: boolean,
  scrollMotion: ReaderControlMorphScrollState,
  minimumQuickScrollOffset: number,
  minimumScrollPath: ReaderControlMorphScrollPath | undefined,
): ReaderTtsMorphScrollStep | undefined {
  if (offset === undefined || !Number.isFinite(offset)) return undefined;
  if (minimumScrollPath !== undefined) {
    const target = sampleReaderControlMorphScrollPath(minimumScrollPath, p);
    const nextMotion = observeReaderControlMorphScroll(scrollMotion, offset, false);
    const completed = currentInputEnabled && (p === 0 || p === 1);
    return {
      scrollMotion: nextMotion,
      minimumQuickScrollOffset: completed ? (p === 0 ? minimumScrollPath.quickOffset : 0) : minimumQuickScrollOffset,
      minimumScrollPath: completed ? undefined : minimumScrollPath,
      targetOffset: Math.abs(offset - target) > .1 ? target : undefined,
      shouldCallDidScroll: false,
    };
  }
  if (quickMinimumScrollPresentation) {
    return {
      scrollMotion: observeReaderControlMorphScroll(scrollMotion, offset, false),
      minimumQuickScrollOffset: offset,
      minimumScrollPath: undefined,
      targetOffset: undefined,
      shouldCallDidScroll: false,
    };
  }
  const update = advanceReaderControlMorphScroll(scrollMotion, motionProgress, currentInputEnabled, offset);
  return {
    scrollMotion: update.state,
    minimumQuickScrollOffset: minimumQuickScrollOffset,
    minimumScrollPath: undefined,
    targetOffset: update.targetOffset,
    shouldCallDidScroll: update.targetOffset !== undefined,
  };
}

export function computeTtsOutlineOpacity(
  kind: ReaderControlTtsSection,
  motionProgress: number,
  availableWidth: number,
  seekHeight: number,
  onlinePage: boolean,
  minimum: ReaderTtsMinimumProfile | undefined,
  fullViewportHeight: number,
  fullScrollOffset: number,
): number {
  const full = sampleReaderControlTts(1, availableWidth, 0, seekHeight, onlinePage, minimum);
  const actor = kind === 'playback' ? full.playback : kind === 'timer' ? full.timer : full.speed;
  return readerControlMotionOutlineOpacity(motionProgress, actor.y, actor.height, fullViewportHeight, fullScrollOffset);
}

export function computeTtsSharedClipPath(
  kind: ReaderControlTtsSection,
  p: number,
  availableWidth: number,
  seekHeight: number,
  onlinePage: boolean,
  minimum: ReaderTtsMinimumProfile | undefined,
  currentFrame: ReaderControlTtsFrame,
  fullViewportHeight: number,
  fullScrollOffset: number,
  density: number,
): string {
  const full = sampleReaderControlTts(1, availableWidth, 0, seekHeight, onlinePage, minimum);
  const quick = sampleReaderControlTts(0, availableWidth, 0, seekHeight, onlinePage, minimum);
  const a = kind === 'playback' ? full.playback : kind === 'timer' ? full.timer : full.speed;
  const b = kind === 'playback' ? currentFrame.playback : kind === 'timer' ? currentFrame.timer : currentFrame.speed;
  const c = kind === 'playback' ? quick.playback : kind === 'timer' ? quick.timer : quick.speed;
  const clips = readerControlMotionClipRects(p, a, b, c, fullViewportHeight, fullScrollOffset);
  if (kind !== 'timer') return readerControlMotionClipPath(clips, density);
  const speedClips = readerControlMotionClipRects(
    p, full.speed, currentFrame.speed, quick.speed, fullViewportHeight, fullScrollOffset,
  );
  return readerControlMotionClipPath(readerControlTtsTimerVisibleRects(clips, currentFrame, speedClips), density);
}

export function buildTtsActorMeasurementScope(
  minimumIdentity: string,
  readerWindowMetricsRevision: number,
  availableWidth: number,
  availableHeight: number,
  fullViewportHeight: number,
  form: ReaderControlForm,
  p: number,
  fixedIsland: boolean,
  playbackX: number | undefined,
  playbackY: number | undefined,
): string {
  return JSON.stringify([
    minimumIdentity, readerWindowMetricsRevision, availableWidth, availableHeight,
    fullViewportHeight, form, fixedIsland ? 0 : p, fixedIsland, playbackX, playbackY,
  ]);
}

export function isTtsMeasuredActorCurrent(
  minimum: ReaderTtsMinimumProfile | undefined,
  fixedIsland: boolean,
  form: ReaderControlForm,
  p: number,
  playbackWidth: number,
  playbackHeight: number,
  availableWidth: number,
  availableHeight: number,
  fullMeasurement: ReaderControlPlaybackMeasuredRect | undefined,
  quickMeasurement: ReaderControlPlaybackMeasuredRect | undefined,
  fullMeasurementScope: string,
  quickMeasurementScope: string,
  currentScope: string,
): boolean {
  if (minimum === undefined || (!fixedIsland && (form === 'quick' ? p !== 0 : p !== 1))) return false;
  const full = form === 'full';
  const rect = full ? fullMeasurement : quickMeasurement;
  const scope = full ? fullMeasurementScope : quickMeasurementScope;
  const width = full ? playbackWidth : availableWidth;
  const height = full ? playbackHeight : fixedIsland ? READER_ISLAND_C1_STRIP_HEIGHT : availableHeight;
  if (rect === undefined || scope !== currentScope || rect.width <= 0 || rect.height <= 0) return false;
  const sizeError = Math.max(Math.abs(rect.width - width), Math.abs(rect.height - height));
  return fixedIsland && !full ? sizeError <= 0.5 : sizeError < 0.1;
}

export function computeTtsMeasuredMorphRect(
  form: ReaderControlForm,
  fixedIsland: boolean,
  fullMeasurement: ReaderControlPlaybackMeasuredRect | undefined,
  quickMeasurement: ReaderControlPlaybackMeasuredRect | undefined,
  fullMeasurementScrollOffset: number,
  islandMeasurementScrollOffset: number,
  scrollerOffset: number | undefined,
): ReaderControlPlaybackMeasuredRect | undefined {
  let scrolled: ReaderControlPlaybackMeasuredRect | undefined = undefined;
  if (form === 'full' && fullMeasurement !== undefined) {
    if (scrollerOffset === undefined || !Number.isFinite(scrollerOffset)) return undefined;
    scrolled = {
      left: fullMeasurement.left,
      top: fullMeasurement.top - (scrollerOffset - fullMeasurementScrollOffset),
      width: fullMeasurement.width,
      height: fullMeasurement.height,
    };
  }
  const islandOffset = fixedIsland ? (scrollerOffset ?? 0) - islandMeasurementScrollOffset : 0;
  const scrolledQuick: ReaderControlPlaybackMeasuredRect | undefined =
    quickMeasurement === undefined || islandOffset === 0 ? quickMeasurement : {
      left: quickMeasurement.left,
      top: quickMeasurement.top - islandOffset,
      width: quickMeasurement.width,
      height: quickMeasurement.height,
    };
  return readerControlPlaybackMeasuredSource(form, scrolledQuick, scrolled);
}

export function isTtsQuickMinimumScrollPresentation(
  p: number,
  profile: ReaderTtsMinimumProfile | undefined,
  availableHeight: number,
): boolean {
  return p === 0 && profile !== undefined && !readerControlExtentFits(profile.minimum.quick.heightVp, availableHeight);
}

export function sharedTtsScrollTranslation(
  minimumScrollPath: ReaderControlMorphScrollPath | undefined,
  nativeScrollOffset: number,
  p: number,
  quickMinimumScrollPresentation: boolean,
  scrollMotion: ReaderControlMorphScrollState,
  motionProgress: number,
): number {
  if (minimumScrollPath !== undefined) return nativeScrollOffset - sampleReaderControlMorphScrollPath(minimumScrollPath, p);
  if (quickMinimumScrollPresentation) return 0;
  return readerControlMorphScrollTranslation(scrollMotion, motionProgress);
}

export interface ReaderTtsMinimumMeasurerBundle {
  measurer: ReaderControlModuleMeasurer;
  profileReader: ReaderControlPlaybackProfileReader;
}

export interface ReaderTtsMeasurerTicketState {
  ticket: string;
}

export function createTtsMinimumMeasurerBundle(
  context: UIContext,
  facts: ReaderTtsMinimumFacts,
  minimumProfiles: Map<string, ReaderTtsMinimumProfile>,
  ticketState: ReaderTtsMeasurerTicketState,
  getMinimumKey: () => string,
  getMeasuredPlaybackErrorHeight: () => number,
  isCurrent: (measurer: ReaderControlModuleMeasurer) => boolean,
): ReaderTtsMinimumMeasurerBundle {
  const cache = new Map<string, ReaderTtsMinimumProfile>();
  const measurer: ReaderControlModuleMeasurer = (
    widths: ReaderControlCandidateWidths,
    key: string,
  ): ReaderControlModuleMinimum | undefined => {
    if (!isCurrent(measurer)) return undefined;
    let profile = cache.get(key);
    if (profile === undefined) {
      profile = measureReaderTtsMinimum(context, widths, facts);
      if (profile === undefined) return undefined;
      cache.set(key, profile);
    }
    const ticket = key.slice(0, key.lastIndexOf('|'));
    if (ticket !== ticketState.ticket) {
      const selected = minimumProfiles.get(getMinimumKey());
      minimumProfiles.clear();
      if (selected !== undefined) minimumProfiles.set(getMinimumKey(), selected);
      ticketState.ticket = ticket;
    }
    minimumProfiles.set(key, profile);
    return profile.minimum;
  };
  const profileReader: ReaderControlPlaybackProfileReader = (key: string): ReaderControlPlaybackProfileData | undefined => {
    if (!isCurrent(measurer)) return undefined;
    return { tts: cache.get(key), ttsFacts: facts, ttsPlaybackErrorHeight: getMeasuredPlaybackErrorHeight() };
  };
  return { measurer: measurer, profileReader: profileReader };
}

export interface ReaderTtsTimerUpdate {
  minutes: number;
  seconds: number;
  mode: ReaderTtsTimerMode;
}

export function computeTtsTimerPresetUpdate(minutes: number | 'chapterEnd'): ReaderTtsTimerUpdate {
  if (minutes === 'chapterEnd') return { minutes: 0, seconds: 0, mode: 'chapterEnd' };
  if (minutes === 0) return { minutes: 0, seconds: 0, mode: 'off' };
  return { minutes: minutes, seconds: 0, mode: 'duration' };
}

export function computeTtsPendingSettled(
  pendingRate: number,
  stateRate: number,
  displayedViewRate: number | undefined,
): boolean {
  return pendingRate >= READER_TTS_RATE_MIN &&
    Math.abs(stateRate - pendingRate) <= 0.001 &&
    Math.abs((displayedViewRate ?? stateRate) - pendingRate) <= 0.001;
}

export function roundTtsRate(value: number): number {
  return Math.round(value * READER_TTS_RATE_STEP_SCALE) / READER_TTS_RATE_STEP_SCALE;
}
