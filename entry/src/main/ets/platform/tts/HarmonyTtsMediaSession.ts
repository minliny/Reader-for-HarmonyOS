import common from '@ohos.app.ability.common';
import deviceInfo from '@ohos.deviceInfo';
import { avSession } from '@kit.AVSessionKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { AsyncSerialLane } from '../../common/AsyncSerialLane';
import { type ReaderTtsHostEvent, type ReaderTtsMediaMetadata } from '../contracts/ReaderTtsHostContract';
import { isReaderTtsSupportedPlaybackRate, readerTtsSupportedPlaybackRates } from '../contracts/ReaderTtsPlaybackRates';

const LOG_DOMAIN = 0x5244;
const DEFAULT_MEDIA_METADATA: ReaderTtsMediaMetadata = {
  assetId: 'reader-tts',
  title: 'Reader 朗读',
};

function clipMetadataText(value: string | undefined, maxLength: number): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  if (trimmed.length === 0) return undefined;
  return Array.from(trimmed).slice(0, maxLength).join('');
}

function normalizeMediaMetadata(metadata: ReaderTtsMediaMetadata): ReaderTtsMediaMetadata {
  return {
    assetId: clipMetadataText(metadata.assetId, 128) ?? DEFAULT_MEDIA_METADATA.assetId,
    title: clipMetadataText(metadata.title, 120) ?? DEFAULT_MEDIA_METADATA.title,
    subtitle: clipMetadataText(metadata.subtitle, 120),
    artist: clipMetadataText(metadata.artist, 80),
    mediaImage: clipMetadataText(metadata.mediaImage, 512),
  };
}

function sameMediaMetadata(first: ReaderTtsMediaMetadata, second: ReaderTtsMediaMetadata): boolean {
  return first.assetId === second.assetId && first.title === second.title &&
    first.subtitle === second.subtitle && first.artist === second.artist &&
    first.mediaImage === second.mediaImage;
}

export type ReaderTtsPublishedPlaybackState =
  'preparing' | 'playing' | 'paused' | 'completed' | 'stopped' | 'error';

export interface ReaderTtsMediaSessionBridge {
  attachAbilityContext?(context: common.UIAbilityContext): void;
  setEventListener(listener: ((event: ReaderTtsHostEvent) => void) | undefined): void;
  activate(): Promise<void>;
  deactivate(): Promise<void>;
  publish(state: ReaderTtsPublishedPlaybackState, rate?: number): void;
  setBackgroundPlaybackEnabled?(enabled: boolean): void;
  updateMetadata?(metadata: ReaderTtsMediaMetadata): void;
  close(): Promise<void>;
}

/** Host-only AVSession bridge for lock-screen, headset, and background controls. */
export class HarmonyTtsMediaSession implements ReaderTtsMediaSessionBridge {
  private context: common.UIAbilityContext;
  private listener: ((event: ReaderTtsHostEvent) => void) | undefined = undefined;
  private session: avSession.AVSession | undefined = undefined;
  private operationTail: Promise<void> = Promise.resolve();
  private closed: boolean = false;
  private initialized: boolean = false;
  private active: boolean = false;
  private backgroundPlaybackEnabled: boolean = false;
  private backgroundModePublished: boolean | undefined = undefined;
  private metadata: ReaderTtsMediaMetadata = { ...DEFAULT_MEDIA_METADATA };
  private publishedMetadata: ReaderTtsMediaMetadata | undefined = undefined;
  // Retain exact unreleased native identities across a rebuilt runtime.
  // This is AVSession-specific retirement, never a business task/error bus.
  private static readonly retiring: Set<HarmonyTtsMediaSession> = new Set<HarmonyTtsMediaSession>();
  private static readonly released: WeakSet<avSession.AVSession> = new WeakSet<avSession.AVSession>();
  private static readonly speedListeners: WeakMap<avSession.AVSession, (speed: number) => void> =
    new WeakMap<avSession.AVSession, (speed: number) => void>();
  private static readonly releaseLane: AsyncSerialLane = new AsyncSerialLane();

  constructor(context: common.UIAbilityContext) {
    this.context = context;
  }

  attachAbilityContext(context: common.UIAbilityContext): void {
    this.context = context;
  }

  setEventListener(listener: ((event: ReaderTtsHostEvent) => void) | undefined): void {
    if (!this.closed) this.listener = listener;
  }

  async activate(): Promise<void> {
    if (this.closed) throw new Error('Reader TTS AVSession is closed');
    const task = this.operationTail.then(async (): Promise<void> => {
      if (this.closed) throw new Error('Reader TTS AVSession admission retired');
      if (this.active) return;
      const session = await this.ensureSession();
      if (this.closed) throw new Error('Reader TTS AVSession admission retired');
      await session.activate();
      if (!this.closed && this.session === session) this.active = true;
    });
    this.observe(task);
    await task;
  }

  async deactivate(): Promise<void> {
    if (this.closed) return;
    const task = this.operationTail.then(async (): Promise<void> => {
      const session = this.session;
      if (this.closed || !this.active || session === undefined) return;
      await session.deactivate();
      if (this.session === session) this.active = false;
    });
    this.observe(task);
    await task;
  }

  isActive(): boolean { return this.active && !this.closed; }

  publish(state: ReaderTtsPublishedPlaybackState, rate?: number): void {
    if (this.closed) return;
    const task = this.operationTail.then(async (): Promise<void> => {
      if (this.closed) return;
      // Terminal state is sent only to an existing, fully initialized session.
      if (!this.initialized && (state === 'stopped' || state === 'completed' || state === 'error')) return;
      const session = await this.ensureSession();
      if (this.closed) return;
      const playback: avSession.AVPlaybackState = { state: this.toAvState(state) };
      if (HarmonyTtsMediaSession.speedListeners.has(session) &&
        rate !== undefined && isReaderTtsSupportedPlaybackRate(rate)) playback.speed = rate;
      await session.setAVPlaybackState(playback);
    });
    this.observe(task);
  }

  setBackgroundPlaybackEnabled(enabled: boolean): void {
    if (this.closed || this.backgroundPlaybackEnabled === enabled) return;
    this.backgroundPlaybackEnabled = enabled;
    if (this.session === undefined) return;
    const task = this.operationTail.then(async (): Promise<void> => {
      if (!this.closed && this.initialized && this.session !== undefined) await this.publishBackgroundMode(this.session);
    });
    this.observe(task);
  }

  updateMetadata(metadata: ReaderTtsMediaMetadata): void {
    if (this.closed) return;
    const normalized = normalizeMediaMetadata(metadata);
    const sameDesired = sameMediaMetadata(this.metadata, normalized);
    if (this.session === undefined) {
      if (!sameDesired) this.metadata = normalized;
      return;
    }
    if (sameDesired && this.publishedMetadata !== undefined && sameMediaMetadata(this.publishedMetadata, normalized)) {
      return;
    }
    this.metadata = normalized;
    const task = this.operationTail.then(async (): Promise<void> => {
      const session = this.session;
      if (this.closed || !this.initialized || session === undefined) return;
      await session.setAVMetadata(this.buildAvMetadata(normalized));
      if (!this.closed && this.session === session) {
        this.publishedMetadata = normalized;
      }
    });
    this.observe(task);
  }

  async close(): Promise<void> {
    this.closed = true; this.active = false; this.listener = undefined;
    this.publishedMetadata = undefined;
    HarmonyTtsMediaSession.retiring.add(this);
    const task = this.operationTail.then(async (): Promise<void> => {
      const session = this.session;
      if (session !== undefined) {
        await HarmonyTtsMediaSession.release(session);
        if (this.session === session) { this.session = undefined; this.initialized = false; }
      }
      HarmonyTtsMediaSession.retiring.delete(this);
    });
    this.observe(task);
    await task;
  }

  private async ensureSession(): Promise<avSession.AVSession> {
    if (this.closed) throw new Error('Reader TTS AVSession is closed');
    if (this.session !== undefined && this.initialized) return this.session;
    if (this.session !== undefined) {
      await HarmonyTtsMediaSession.release(this.session);
      this.session = undefined;
    }
    // A failed destruction stays owned. A successor retries exact retirement
    // before creating another optional platform session.
    for (const previous of Array.from(HarmonyTtsMediaSession.retiring)) await previous.close();
    if (this.closed) throw new Error('Reader TTS AVSession admission retired');
    const session = await avSession.createAVSession(this.context, 'ReaderTts', 'audio');
    this.session = session;
    this.backgroundModePublished = undefined;
    this.publishedMetadata = undefined;
    if (this.closed) throw new Error('Reader TTS AVSession closed during initialization');
    try {
      // AVSession requires metadata for both the lock screen and headset commands.
      const initialMetadata = { ...this.metadata };
      await session.setAVMetadata(this.buildAvMetadata(initialMetadata));
      if (this.closed) throw new Error('Reader TTS AVSession closed during initialization');
      this.publishedMetadata = initialMetadata;
      session.on('play', (): void => this.emit(session, 'play'));
      session.on('pause', (): void => this.emit(session, 'pause'));
      session.on('stop', (): void => this.emit(session, 'stop'));
      session.on('playNext', (): void => this.emit(session, 'next'));
      session.on('playPrevious', (): void => this.emit(session, 'previous'));
      await this.publishBackgroundMode(session);
      if (!this.closed) await this.registerSpeedControl(session);
      if (this.closed) throw new Error('Reader TTS AVSession closed during initialization');
      this.initialized = true;
      return session;
    } catch (error) {
      try {
        await HarmonyTtsMediaSession.release(session);
        if (this.session === session) this.session = undefined;
      } catch (releaseError) {
        // Keep the uninitialized session for a later release attempt.
        this.logFailure('setup rollback', releaseError as Error);
      }
      throw error;
    }
  }

  private async publishBackgroundMode(session: avSession.AVSession): Promise<void> {
    const enabled = this.backgroundPlaybackEnabled;
    if (this.backgroundModePublished === enabled) return;
    try {
      if (deviceInfo.distributionOSApiVersion >= 60101) {
        await session.setBackgroundPlayMode(enabled ? avSession.BackgroundPlayMode.ENABLE_BACKGROUND_PLAY :
          avSession.BackgroundPlayMode.DISABLE_BACKGROUND_PLAY);
        this.backgroundModePublished = enabled;
      }
    } catch (error) {
      this.logFailure('background playback mode', error as Error);
    }
  }

  private async registerSpeedControl(session: avSession.AVSession): Promise<void> {
    try {
      if (deviceInfo.distributionOSApiVersion >= 260000) {
        if (deviceInfo.apiAvailable('26.0.0')) {
          await session.setSupportedPlaySpeeds(readerTtsSupportedPlaybackRates());
          if (this.closed) return;
          const listener = (rate: number): void => {
            if (this.isActive() && this.session === session && isReaderTtsSupportedPlaybackRate(rate)) {
              this.listener?.({ type: 'mediaRate', rate });
            }
          };
          session.on('setSpeed', listener);
          HarmonyTtsMediaSession.speedListeners.set(session, listener);
          await session.setMediaCenterControlType(['playPrevious', 'playNext', 'setSpeed']);
        }
      }
    } catch (error) {
      this.logFailure('media speed control', error as Error);
    }
  }

  private static release(session: avSession.AVSession): Promise<void> {
    return HarmonyTtsMediaSession.releaseLane.enqueue(async (): Promise<void> => {
      if (HarmonyTtsMediaSession.released.has(session)) return;
      try { session.off('play'); } catch (_) { /* Best-effort listener cleanup during AVSession release. */ }
      try { session.off('pause'); } catch (_) { /* Best-effort listener cleanup during AVSession release. */ }
      try { session.off('stop'); } catch (_) { /* Best-effort listener cleanup during AVSession release. */ }
      try { session.off('playNext'); } catch (_) { /* Best-effort listener cleanup during AVSession release. */ }
      try { session.off('playPrevious'); } catch (_) { /* Best-effort listener cleanup during AVSession release. */ }
      const speedListener = HarmonyTtsMediaSession.speedListeners.get(session);
      if (speedListener !== undefined) {
        try { session.off('setSpeed', speedListener); } catch (_) { /* Best-effort listener cleanup during AVSession release. */ }
      }
      try { await session.deactivate(); } catch (_) { /* Destroy supplies the authoritative receipt. */ }
      // The retired owner retains this exact identity until destroy succeeds.
      await session.destroy();
      HarmonyTtsMediaSession.released.add(session);
      HarmonyTtsMediaSession.speedListeners.delete(session);
    });
  }

  private buildAvMetadata(metadata: ReaderTtsMediaMetadata): avSession.AVMetadata {
    const result: avSession.AVMetadata = {
      assetId: metadata.assetId,
      title: metadata.title,
    };
    const secondary = metadata.subtitle ?? metadata.artist;
    if (secondary !== undefined) {
      result.artist = secondary;
    }
    if (metadata.artist !== undefined) {
      result.author = metadata.artist;
    }
    if (metadata.subtitle !== undefined && metadata.artist !== undefined) {
      result.album = metadata.subtitle;
    }
    if (metadata.mediaImage !== undefined) {
      result.mediaImage = metadata.mediaImage;
    }
    return result;
  }

  private emit(session: avSession.AVSession, action: 'play' | 'pause' | 'stop' | 'next' | 'previous'): void {
    if (this.isActive() && this.session === session) this.listener?.({ type: 'mediaControl', action });
  }

  private toAvState(state: ReaderTtsPublishedPlaybackState): avSession.PlaybackState {
    if (state === 'preparing') return avSession.PlaybackState.PLAYBACK_STATE_PREPARE;
    if (state === 'playing') return avSession.PlaybackState.PLAYBACK_STATE_PLAY;
    if (state === 'paused') return avSession.PlaybackState.PLAYBACK_STATE_PAUSE;
    if (state === 'completed') return avSession.PlaybackState.PLAYBACK_STATE_COMPLETED;
    if (state === 'error') return avSession.PlaybackState.PLAYBACK_STATE_ERROR;
    return avSession.PlaybackState.PLAYBACK_STATE_STOP;
  }

  private observe(task: Promise<void>): void {
    this.operationTail = task.catch((error: Error): void => this.logFailure('operation', error));
  }

  private logFailure(step: string, error: Error): void {
    try { hilog.error(LOG_DOMAIN, 'Reader', 'TTS AVSession %{public}s failed: %{private}s', step, error.message); }
    catch (_) { /* Keep the operation queue usable when the log sink fails. */ }
  }
}
