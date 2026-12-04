import type { ReaderTtsHost, ReaderTtsHostEvent } from '../../../platform/contracts/ReaderTtsHostContract.ts';
import { errorMessageOf } from '../../../common/ErrorMessage.ts';
import type { ReaderTtsState } from './ReaderTtsState.ts';
import type { ReaderTtsConfig } from './ReaderTtsGateway.ts';
import {
  type ActiveSession,
  type HostTtsTransportState,
  type ReaderTtsAuditionCode,
  type ReaderTtsAuditionInput,
  type ReaderTtsAuditionOutcome,
  type ReaderTtsAuditionSession,
  type ReaderTtsCoordinatorGateway,
} from './ReaderTtsSessionTypes.ts';
import {
  isValidTtsAuditionInput,
  logTtsCoordinatorEvent,
  nextTtsAuditionOperationId,
  reportTtsAudition,
  traceTtsAudition,
} from './ReaderTtsSessionHelpers.ts';

export interface TtsAuditionAndProbePort {
  isDisposed(): boolean;
  getHost(): ReaderTtsHost;
  getGateway(): ReaderTtsCoordinatorGateway;
  getActive(): ActiveSession | undefined;
  getProbedConfig(): ReaderTtsConfig | undefined;
  setProbedConfig(config: ReaderTtsConfig | undefined): void;
  getState(): ReaderTtsState;
  setState(state: ReaderTtsState): void;
  getTransport(): HostTtsTransportState;
  setTransport(transport: HostTtsTransportState): void;
  getAudition(): ReaderTtsAuditionSession | undefined;
  setAudition(session: ReaderTtsAuditionSession | undefined): void;
  pause(): Promise<void>;
  stopHostTransportImmediately(): Promise<Error | undefined>;
  enqueue(operation: () => Promise<void>): Promise<void>;
  voidLogged(promise: Promise<void>, stage: string): void;
}

export function startTtsVoiceAudition(port: TtsAuditionAndProbePort, input: ReaderTtsAuditionInput): Promise<void> {
  if (port.isDisposed() || !isValidTtsAuditionInput(input)) {
    return Promise.reject(new Error('试听参数无效'));
  }
  const previous = stopTtsVoiceAudition(port);
  const pause = port.pause();
  let resolve: () => void = (): void => {};
  let reject: (error: Error) => void = (_error: Error): void => {};
  const completed = new Promise<void>((accept, fail): void => { resolve = accept; reject = fail; });
  // Core Speech Kit accepts alphanumeric request IDs. One process-wide
  // sequence identifies the native preview and its diagnostic receipt.
  const operationId = nextTtsAuditionOperationId();
  const session: ReaderTtsAuditionSession = {
    requestId: `ReaderTtsAudition${operationId}`,
    operationId,
    started: false,
    observe: input.observe,
    trace: input.trace,
    restoreEngine: port.getActive()?.config?.engine ?? port.getProbedConfig()?.engine,
    timer: -1,
    resolve,
    reject,
  };
  port.setAudition(session);
  traceTtsAudition(session, 'admitted');
  session.timer = globalThis.setTimeout((): void => {
    traceTtsAudition(session, 'timeout');
    port.voidLogged(finishTtsVoiceAudition(port, session, { state: 'failed', code: 'timeout' },
      new Error('试听超时，请重试')), 'audition.timeout');
  }, 15000) as number;
  const current = (): boolean => port.getAudition() === session && !port.isDisposed();
  const host = port.getHost();
  const prepare = port.enqueue(async (): Promise<void> => {
    let stage: ReaderTtsAuditionCode = 'book-pause';
    try {
      await previous;
      await pause;
      if (!current()) return;
      traceTtsAudition(session, 'book-paused');
      stage = 'engine-selection';
      const selected = await host.selectEngine(input.engine ?? session.restoreEngine);
      if (!current()) return;
      if (!selected) throw new Error('当前试听引擎不可用');
      traceTtsAudition(session, 'engine-selected');
      stage = 'voice-probe';
      const probe = await host.probe(input.language, input.person, true);
      if (!current()) return;
      if (!probe.available && probe.unavailableCode !== undefined) {
        port.voidLogged(finishTtsVoiceAudition(port, session, { state: 'unavailable', code: probe.unavailableCode },
          new Error(probe.reason ?? '当前音色不可用')), 'audition.probe');
        return;
      }
      if (!probe.available) throw new Error(probe.reason ?? '当前音色不可用');
      traceTtsAudition(session, 'voice-probed');
      stage = 'audio-session';
      host.setBackgroundPlaybackEnabled?.(false);
      await host.activateAudioSession(false);
      if (!current()) return;
      traceTtsAudition(session, 'audio-activated');
      // Speaking is an owned transport operation. Its completion is delivered by
      // the existing Host listener; a missing acceptance ACK must not hold
      // the config lane and prevent cancellation/engine restoration.
      stage = 'native-speak';
      traceTtsAudition(session, 'speak-dispatched');
      void host.speak({
        requestId: session.requestId,
        exactVoice: true,
        text: '这是音色试听。愿你在阅读中，发现更广阔的世界。',
        language: input.language,
        person: input.person,
        rate: input.rate ?? 1,
        pitch: input.pitch ?? 1,
        engine: input.engine ?? session.restoreEngine,
      }).catch((error: Error): void => {
        port.voidLogged(finishTtsVoiceAudition(port, session, { state: 'failed', code: 'native-speak' }, error), 'audition.speak');
      });
    } catch (error) {
      // Release after this operation returns; awaiting our own queued cleanup would deadlock.
      port.voidLogged(finishTtsVoiceAudition(port, session, { state: 'failed', code: stage },
        new Error(errorMessageOf(error))), 'audition.prepare');
    }
  });
  void prepare.catch((error: Error): void => {
    port.voidLogged(finishTtsVoiceAudition(port, session, { state: 'failed', code: 'book-pause' }, error), 'audition.prepare');
  });
  return completed;
}

export function stopTtsVoiceAudition(port: TtsAuditionAndProbePort): Promise<void> {
  const session = port.getAudition();
  if (session === undefined) return Promise.resolve();
  traceTtsAudition(session, 'owner-cancelled');
  return finishTtsVoiceAudition(port, session);
}

export function finishTtsVoiceAudition(
  port: TtsAuditionAndProbePort,
  session: ReaderTtsAuditionSession,
  outcome?: ReaderTtsAuditionOutcome,
  failure?: Error,
): Promise<void> {
  if (port.getAudition() !== session) return Promise.resolve();
  port.setAudition(undefined);
  globalThis.clearTimeout(session.timer);
  const stopping = port.stopHostTransportImmediately();
  const host = port.getHost();
  return port.enqueue(async (): Promise<void> => {
    let result = failure;
    let terminal = outcome;
    try {
      const stopError = await stopping;
      if (stopError !== undefined) throw stopError;
      await host.deactivateAudioSession();
      if (!await host.selectEngine(session.restoreEngine)) throw new Error('试听后恢复朗读引擎失败');
    } catch (error) {
      logTtsCoordinatorEvent('audition.cleanup', errorMessageOf(error));
      result ??= new Error(errorMessageOf(error));
      terminal = { state: 'failed', code: 'cleanup' };
    }
    if (terminal !== undefined) reportTtsAudition(session, terminal.state, terminal.code);
    if (result === undefined) session.resolve();
    else session.reject(result);
  });
}

export function handleTtsAuditionHostEvent(
  port: TtsAuditionAndProbePort,
  audition: ReaderTtsAuditionSession,
  event: ReaderTtsHostEvent,
): boolean {
  if ('requestId' in event && event.requestId === audition.requestId) {
    if (event.type === 'start' && !audition.started) {
      audition.started = true;
      reportTtsAudition(audition, 'started');
    } else if (event.type === 'error') {
      port.voidLogged(finishTtsVoiceAudition(port, audition, { state: 'failed', code: 'native-error' },
        new Error(event.message)), 'audition.error');
    } else if (event.type === 'stop') {
      port.voidLogged(finishTtsVoiceAudition(port, audition, { state: 'failed', code: 'native-stop' },
        new Error('试听已停止，请重试')), 'audition.stop');
    } else if (event.type === 'complete' && event.completion === 'audio') {
      traceTtsAudition(audition, 'audio-complete-callback');
      port.voidLogged(finishTtsVoiceAudition(port, audition, { state: 'completed' }), 'audition.complete');
    }
    return true;
  }
  if (event.type === 'interruption') {
    if (event.action === 'pause' || event.action === 'stop') {
      const paused = event.action === 'pause';
      port.voidLogged(finishTtsVoiceAudition(port, audition,
        { state: 'failed', code: paused ? 'audio-session-paused' : 'audio-session-stopped' },
        new Error(paused ? '系统音频会话已暂停，请重试试听' : '系统音频会话已停止，请重试试听')), 'audition.interruption');
    } else if (event.action === 'resume') {
      traceTtsAudition(audition, 'audio-session-resumed');
    }
    return true;
  }
  if (event.type === 'deviceChange') {
    if (event.action === 'stop') {
      port.voidLogged(finishTtsVoiceAudition(port, audition, { state: 'failed', code: 'output-device-stopped' },
        new Error('音频输出设备已切换，请重试试听')), 'audition.deviceChange');
    } else {
      traceTtsAudition(audition, 'output-device-continue');
    }
    return true;
  }
  return false;
}

export async function probeTtsAvailability(
  port: TtsAuditionAndProbePort,
  publishPlaybackState: boolean = true,
  isAdmitted: () => boolean = (): boolean => true,
): Promise<boolean> {
  // Public stop/start intents update transport state synchronously before
  // entering the operation tail. Capture the generation here so a probe
  // that is already awaiting a platform call cannot publish idle/unavailable
  // state over that newer intent when its callback resumes.
  const probeGeneration = port.getTransport().sessionGeneration;
  const isProbeCurrent = (): boolean => !port.isDisposed() && isAdmitted() &&
    port.getTransport().sessionGeneration === probeGeneration;
  const hadActiveSession = port.getActive() !== undefined;
  if (publishPlaybackState && !hadActiveSession && isProbeCurrent()) {
    port.setState({ ...port.getState(), status: 'probing' });
  }
  const host = port.getHost();
  try {
    const config = await port.getGateway().getConfig();
    if (!isProbeCurrent()) return false;
    // A session may have been admitted while getConfig awaited. Do not
    // select another engine in that case: the session's prepare transaction
    // owns the router, and probing the already-selected Host is sufficient.
    if (port.getActive() !== undefined) {
      const probe = await host.probe();
      if (!isProbeCurrent()) return false;
      return probe.available;
    }
    port.setProbedConfig(config);
    await host.selectEngine(config?.engine);
    if (!isProbeCurrent()) return false;
    // start() can be called while selectEngine is awaiting a platform
    // response. Its prepare transaction will select the correct engine;
    // avoid publishing the stale probe's engine classification.
    if (port.getActive() !== undefined) {
      const probe = await host.probe();
      if (!isProbeCurrent()) return false;
      return probe.available;
    }
    port.setTransport({
      ...port.getTransport(),
      engine: config?.engine?.startsWith('http-tts:') ? 'http' : 'system',
    });
    const probe = await host.probe();
    if (!isProbeCurrent()) return false;
    const state = port.getState();
    if (!probe.available) {
      if (publishPlaybackState && port.getActive() === undefined && isProbeCurrent()) {
        port.setState({
          ...state,
          status: 'unavailable',
          stopReason: 'engineUnavailable',
          errorMessage: probe.reason ?? '当前朗读引擎不可用',
        });
      }
      return false;
    }
    if (publishPlaybackState && port.getActive() === undefined && isProbeCurrent()) {
      const wasEngineUnavailable = state.stopReason === 'engineUnavailable';
      port.setState({
        ...state,
        status: 'idle',
        stopReason: wasEngineUnavailable ? undefined : state.stopReason,
        errorMessage: wasEngineUnavailable ? undefined : state.errorMessage,
      });
    }
    return true;
  } catch (error) {
    const detail = errorMessageOf(error);
    logTtsCoordinatorEvent('probe', detail);
    if (!publishPlaybackState) throw error;
    if (port.getActive() === undefined && isProbeCurrent()) {
      port.setState({
        ...port.getState(),
        status: 'unavailable',
        stopReason: 'engineUnavailable',
        errorMessage: detail.length > 0 ? detail : '朗读可用性探测失败',
      });
    }
    return false;
  }
}
