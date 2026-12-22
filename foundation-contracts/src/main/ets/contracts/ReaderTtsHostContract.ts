export type ReaderTtsNativeSpeakPoint =
  'enter' | 'return' | 'engine-cache-hit' | 'engine-cache-alias-hit' | 'engine-cache-miss';

export type ReaderTtsHostPlaybackState = 'preparing' | 'playing' | 'paused' | 'completed' | 'stopped' | 'error';

export type ReaderTtsMediaMetadata = {
  assetId: string;
  title: string;
  subtitle?: string;
  artist?: string;
  mediaImage?: string;
};

export type ReaderTtsHostSpeakRequest = {
  requestId: string;
  /** Process-local diagnostics identity, never speech/book/provider data. */
  traceOperationId?: number;
  traceNativeSpeak?: (point: ReaderTtsNativeSpeakPoint) => void;
  text: string;
  rate: number;
  pitch: number;
  language: string;
  person: number;
  /** An explicit replacement must reject rather than accepting a fallback voice. */
  exactVoice?: boolean;
  engine?: string;
};

export type ReaderTtsHostEvent =
  | { type: 'start'; requestId: string }
  | { type: 'complete'; requestId: string; completion: 'audio' | 'synthesis' }
  | { type: 'stop'; requestId: string }
  | { type: 'error'; requestId: string; message: string }
  | { type: 'interruption'; action: 'pause' | 'resume' | 'stop' | 'duck' | 'unduck' }
  | { type: 'deviceChange'; action: 'continue' | 'stop' }
  | { type: 'mediaControl'; action: 'play' | 'pause' | 'stop' | 'next' | 'previous' }
  | { type: 'mediaRate'; rate: number }
  | { type: 'backgroundLeaseRevoked' };

export type ReaderTtsHostProbe = {
  available: boolean;
  /** Specific unavailability cause: capability, voice, or engine init failure. */
  reason?: string;
  unavailableCode?: 'system-capability-missing';
};

export interface ReaderTtsHost {
  /**
   * Owner-scoped listener registration: a later clearEventListener(owner) must
   * only detach the listener when `owner` is still the registered one, so a
   * torn-down page can never drop a newer page's listener on a shared Host.
   */
  setEventListener(listener: ((event: ReaderTtsHostEvent) => void) | undefined, owner: string): void;
  clearEventListener(owner: string): void;
  isEventListenerOwner?(owner: string): boolean;
  canMutateHost?(owner: string): boolean;
  selectEngine(engine?: string, owner?: string): Promise<boolean>;
  selectEngineForAudition?(engine?: string, owner?: string): Promise<boolean>;
  probe(language?: string, person?: number, exactVoice?: boolean): Promise<ReaderTtsHostProbe>;
  isAvailable(): Promise<boolean>;
  activateAudioSession(allowMixing: boolean, owner?: string): Promise<void>;
  deactivateAudioSession(intent?: 'pause', owner?: string): Promise<void>;
  speak(request: ReaderTtsHostSpeakRequest): Promise<void>;
  /** Optional one-slice lookahead; implementations must bound and cancel it. */
  prefetchNext?(request: ReaderTtsHostSpeakRequest): void;
  stop(owner?: string): Promise<void>;
  publishPlaybackState(state: ReaderTtsHostPlaybackState, rate?: number, owner?: string): void;
  /** Optional policy gate for the platform continuous-task lease. */
  setBackgroundPlaybackEnabled?(enabled: boolean, owner?: string): void;
  /** Optional AVSession lock-screen / media-center metadata update. */
  updateMediaMetadata?(metadata: ReaderTtsMediaMetadata, owner?: string): void;
}
