import type { ReaderTtsHost } from '../../../platform/contracts/ReaderTtsHostContract.ts';
import { errorMessageOf } from '../../../common/ErrorMessage.ts';
import { readerTtsCoreRateForMultiplier, type ReaderTtsSessionIdentity, type ReaderTtsState, type ReaderTtsStopReason } from './ReaderTtsState.ts';
import type { ReaderTtsQueueSnapshot } from './ReaderTtsGateway.ts';
import {
  TTS_RATE_MAX,
  TTS_RATE_MIN,
  type ActiveSession,
  type HostTtsTransportState,
  type ReaderTtsAuditionSession,
  type ReaderTtsCoordinatorGateway,
} from './ReaderTtsSessionTypes.ts';
import { nextTtsGeneration } from './ReaderTtsSessionHelpers.ts';

export interface TtsPreferenceTransitionPort {
  isDisposed(): boolean;
  getHost(): ReaderTtsHost;
  getGateway(): ReaderTtsCoordinatorGateway;
  getActive(): ActiveSession | undefined;
  getAudition(): ReaderTtsAuditionSession | undefined;
  getState(): ReaderTtsState;
  setState(state: ReaderTtsState): void;
  getTransport(): HostTtsTransportState;
  getControlGeneration(): number;
  retireControlIntent(): number;
  isSessionCurrent(identity: ReaderTtsSessionIdentity): boolean;
  stopAudition(): Promise<void>;
  stopHostTransportImmediately(): Promise<Error | undefined>;
  rememberCoreSnapshot(active: ActiveSession, snapshot: ReaderTtsQueueSnapshot): void;
  prepareIntentQueue(
    active: ActiveSession,
    index: number,
    paused: boolean,
    current: () => boolean,
  ): Promise<ReaderTtsQueueSnapshot | undefined>;
  applyCoreSnapshot(snapshot: ReaderTtsQueueSnapshot): void;
  speakSlice(
    active: ActiveSession,
    index: number,
    status: 'preparing',
    voice?: { language: string; person: number },
  ): Promise<boolean>;
  terminateToError(message: string, stopReason: ReaderTtsStopReason): Promise<void>;
  enqueue(operation: () => Promise<void>): Promise<void>;
  voidLogged(promise: Promise<void>, stage: string): void;
}

interface PendingVoiceChoice {
  active: ActiveSession;
  control: number;
  language: string;
  person: number;
  result: Promise<boolean>;
}

interface PendingMixingChoice {
  active: ActiveSession;
  value: boolean;
  result: Promise<boolean>;
}

export class ReaderTtsPreferenceController {
  private voicePreferenceGeneration: number = 0;
  private idleVoicePreparationGeneration: number = 0;
  private pendingVoicePreference: number | undefined = undefined;
  private mixingPreferenceGeneration: number = 0;
  private pendingMixingPreference: number | undefined = undefined;
  private mixingNeedsReconciliation: boolean = false;
  private pendingVoiceChoice: PendingVoiceChoice | undefined = undefined;
  private pendingMixingChoice: PendingMixingChoice | undefined = undefined;

  setRate(port: TtsPreferenceTransitionPort, rate: number): Promise<void> {
    const active = port.getActive();
    const state = port.getState();
    const priorRate = state.rate;
    if (!Number.isFinite(rate) || rate < TTS_RATE_MIN || rate > TTS_RATE_MAX) {
      return Promise.reject(new Error('Reader TTS rate must be between 0.5 and 2.0'));
    }
    // Re-selecting the current rate must retain the in-flight utterance token.
    if (priorRate === rate) return Promise.resolve();
    if (active === undefined || active.plan === undefined || state.sliceIndex === undefined) {
      if (active !== undefined) active.input = { ...active.input, rate };
      port.setState({ ...state, rate });
      return Promise.resolve();
    }
    const priorInputRate = active.input.rate;
    const priorState = { ...state };
    const identity = active.identity;
    const index = state.sliceIndex;
    const controlGeneration = port.retireControlIntent();
    const current = (): boolean => port.isSessionCurrent(identity) && port.getControlGeneration() === controlGeneration;
    port.setState({ ...state, status: 'preparing', rate: priorRate, requestId: undefined, errorMessage: undefined });
    const hostStopTask = port.stopHostTransportImmediately();
    const gateway = port.getGateway();
    return port.enqueue(async (): Promise<void> => {
      try {
        const hostStopError = await hostStopTask;
        if (hostStopError !== undefined) throw hostStopError;
        if (!current()) return;
        const accepted = await gateway.setRate(active.input.chapter, readerTtsCoreRateForMultiplier(rate));
        port.rememberCoreSnapshot(active, accepted);
        if (!current()) return;
        const paused = priorState.status === 'paused' || priorState.status === 'interrupted';
        // Commit the candidate only after Core accepted the precise rate.
        active.input = { ...active.input, rate };
        port.setState({ ...port.getState(), rate });
        const snapshot = await port.prepareIntentQueue(active, index, paused, current);
        if (snapshot === undefined || !current()) return;
        port.applyCoreSnapshot(snapshot);
        if (paused || snapshot.state === 'paused') return;
        await port.speakSlice(active, index, 'preparing');
      } catch (error) {
        if (!current()) throw error;
        active.input = { ...active.input, rate: priorInputRate };
        let restored = true;
        // Core may have accepted the mutation before the transport reported
        // an error. Restore the old value before exposing the failure.
        try {
          const restoredSnapshot = await gateway.setRate(active.input.chapter, readerTtsCoreRateForMultiplier(priorRate));
          port.rememberCoreSnapshot(active, restoredSnapshot);
        } catch (_) {
          restored = false;
        }
        if (!current()) throw error;
        if (!restored) {
          await port.terminateToError(`语速切换失败：${errorMessageOf(error)}`, 'utteranceFailed');
        } else if (priorState.status === 'playing' || priorState.status === 'preparing' ||
          priorState.status === 'resuming') {
          const snapshot = await port.prepareIntentQueue(active, index, false, current);
          if (snapshot === undefined || !current()) throw error;
          port.setState({
            ...port.getState(),
            rate: priorRate,
            status: priorState.status,
            errorMessage: `语速切换失败：${errorMessageOf(error)}`,
          });
          try {
            await port.speakSlice(active, index, 'preparing');
          } catch (recoveryError) {
            if (!current()) throw error;
            await port.terminateToError(`语速切换失败：${errorMessageOf(recoveryError)}`, 'utteranceFailed');
          }
        } else {
          port.setState({
            ...port.getState(),
            rate: priorRate,
            status: priorState.status,
            errorMessage: `语速切换失败：${errorMessageOf(error)}`,
          });
        }
        throw error;
      }
    });
  }

  setAllowMixing(port: TtsPreferenceTransitionPort, allowMixing: boolean): Promise<boolean> {
    const active = port.getActive();
    if (active === undefined) return Promise.resolve(true);
    if (this.pendingMixingChoice?.active === active && this.pendingMixingChoice.value === allowMixing) {
      return this.pendingMixingChoice.result;
    }
    if (this.pendingMixingPreference === undefined && !this.mixingNeedsReconciliation &&
      (active.input.allowMixing ?? false) === allowMixing) {
      return Promise.resolve(true);
    }
    const request = nextTtsGeneration(this.mixingPreferenceGeneration);
    this.mixingPreferenceGeneration = request;
    this.pendingMixingPreference = request;
    const generation = active.identity.sessionGeneration;
    const current = (): boolean => port.getActive() === active && port.getTransport().sessionGeneration === generation &&
      port.isSessionCurrent(active.identity) && request === this.mixingPreferenceGeneration;
    let accepted = false;
    const host = port.getHost();
    const result = port.enqueue(async (): Promise<void> => {
      if (!current()) return;
      if (port.getTransport().audioSession === 'active') {
        this.mixingNeedsReconciliation = true;
        await host.activateAudioSession(allowMixing);
      }
      if (current()) {
        active.input = { ...active.input, allowMixing };
        this.mixingNeedsReconciliation = false;
        accepted = true;
      }
    }).then((): boolean => accepted).catch((error: Error): boolean => {
      if (!current()) return false;
      throw error;
    }).finally((): void => {
      if (this.pendingMixingPreference === request) {
        this.pendingMixingPreference = undefined;
        this.pendingMixingChoice = undefined;
      }
    });
    this.pendingMixingChoice = { active, value: allowMixing, result };
    return result;
  }

  setVoiceForNextSpeech(
    port: TtsPreferenceTransitionPort,
    language: string,
    person: number,
    isAdmitted: () => boolean = (): boolean => true,
  ): void {
    const normalizedLanguage = language.trim();
    if (normalizedLanguage.length === 0 || !Number.isSafeInteger(person) || person < 0) {
      throw new Error('Reader TTS voice requires a language and non-negative person');
    }
    if (!isAdmitted()) return;
    const active = port.getActive();
    if (active !== undefined) {
      active.input = { ...active.input, language: normalizedLanguage, person };
      return;
    }
    const generation = nextTtsGeneration(this.idleVoicePreparationGeneration);
    this.idleVoicePreparationGeneration = generation;
    const host = port.getHost();
    port.voidLogged(port.enqueue(async (): Promise<void> => {
      if (port.isDisposed() || port.getActive() !== undefined || port.getAudition() !== undefined ||
        port.getTransport().engine !== 'system' || generation !== this.idleVoicePreparationGeneration || !isAdmitted()) return;
      // Prepare only the device voice. Explicit play still owns audio and speech.
      await host.probe(normalizedLanguage, person);
    }), 'voice.prepare');
  }

  setVoice(port: TtsPreferenceTransitionPort, language: string, person: number): Promise<boolean> {
    const normalizedLanguage = language.trim();
    if (normalizedLanguage.length === 0 || !Number.isSafeInteger(person) || person < 0) {
      return Promise.reject(new Error('Reader TTS voice requires a language and non-negative person'));
    }
    const active = port.getActive();
    if (active === undefined) return Promise.resolve(true);
    const controlBefore = port.getControlGeneration();
    if (this.pendingVoiceChoice?.active === active && this.pendingVoiceChoice.control === controlBefore &&
      this.pendingVoiceChoice.language === normalizedLanguage && this.pendingVoiceChoice.person === person) {
      return this.pendingVoiceChoice.result;
    }
    if (this.pendingVoicePreference === undefined &&
      (active.input.language ?? 'zh-CN') === normalizedLanguage && (active.input.person ?? 0) === person) {
      return Promise.resolve(true);
    }
    port.voidLogged(port.stopAudition(), 'audition.voice-change');
    const request = nextTtsGeneration(this.voicePreferenceGeneration);
    this.voicePreferenceGeneration = request;
    const priorLanguage = active.input.language;
    const priorPerson = active.input.person;
    const state = port.getState();
    const priorState = { ...state };
    if (active.plan === undefined || state.sliceIndex === undefined ||
      state.status === 'paused' || state.status === 'interrupted') {
      // No transport transaction is needed. Merge only these live settings
      // now so preparation/automatic handoff can read them before speaking.
      active.input = { ...active.input, language: normalizedLanguage, person };
      this.pendingVoicePreference = undefined;
      this.pendingVoiceChoice = undefined;
      return Promise.resolve(true);
    }
    const identity = active.identity;
    const index = state.sliceIndex;
    const controlGeneration = port.retireControlIntent();
    this.pendingVoicePreference = request;
    const current = (): boolean => port.isSessionCurrent(identity) && port.getControlGeneration() === controlGeneration &&
      request === this.voicePreferenceGeneration;
    port.setState({ ...state, status: 'preparing', requestId: undefined, errorMessage: undefined });
    const hostStopTask = port.stopHostTransportImmediately();
    let accepted = false;
    const result = port.enqueue(async (): Promise<void> => {
      try {
        const hostStopError = await hostStopTask;
        if (hostStopError !== undefined) throw hostStopError;
        if (!current()) return;
        const snapshot = await port.prepareIntentQueue(active, index, false, current);
        if (snapshot === undefined || !current()) return;
        port.applyCoreSnapshot(snapshot);
        // Do not expose a tentative voice as the accepted consumer value:
        // a newer intent may retire this native request while it awaits ACK.
        const spoken = await port.speakSlice(active, index, 'preparing', { language: normalizedLanguage, person });
        if (!current()) return;
        if (!spoken) throw new Error('Reader TTS replacement voice was not admitted');
        active.input = { ...active.input, language: normalizedLanguage, person };
        accepted = true;
      } catch (error) {
        if (!current()) return;
        active.input = { ...active.input, language: priorLanguage, person: priorPerson };
        port.setState({ ...port.getState(), status: priorState.status, errorMessage: `音色切换失败：${errorMessageOf(error)}` });
        try {
          if (priorState.status === 'playing' || priorState.status === 'preparing' ||
            priorState.status === 'resuming') {
            const snapshot = await port.prepareIntentQueue(active, index, false, current);
            if (snapshot === undefined || !current()) throw error;
            await port.speakSlice(active, index, 'preparing');
          }
        } catch (recoveryError) {
          if (!current()) throw error;
          await port.terminateToError(`音色切换失败：${errorMessageOf(recoveryError)}`, 'utteranceFailed');
        }
        throw error;
      }
    }).then((): boolean => accepted).finally((): void => {
      if (this.pendingVoicePreference === request) {
        this.pendingVoicePreference = undefined;
        this.pendingVoiceChoice = undefined;
      }
    });
    this.pendingVoiceChoice = { active, control: controlGeneration, language: normalizedLanguage, person, result };
    return result;
  }
}
