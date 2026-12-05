import type { ReaderTtsCapsuleTiming } from '../../../common/ReaderStartupTrace';
import type { ReadingSessionChapter } from './ReadingChapterWindow';
import type { ReaderTtsPreparation } from './ReaderTtsConfigAdmission';
import type { ReaderTtsStartInput } from './ReaderTtsSessionCoordinator';
import type { ReaderTtsState } from './ReaderTtsState';

export interface ReaderControlPlaybackPresentation {
  readonly lifecycleToken: number;
  readonly sourceId: string;
  readonly bookId: string;
  readonly openRevision: number;
  readonly moduleVisitRevision: number;
  readonly module: string;
}

export interface ReaderTtsPlaybackScope {
  readonly lifecycleToken: number;
  readonly selectionToken: number;
  readonly sourceId: string;
  readonly bookId: string;
}

interface ReaderTtsPlayIntent {
  readonly generation: number;
  readonly scope: ReaderTtsPlaybackScope;
  readonly presentation: ReaderControlPlaybackPresentation;
  capsuleFallback: boolean;
}

export interface ReaderTtsPlaybackCoordinator {
  pause(): Promise<void>;
  resume(): Promise<void>;
  hasConfirmedUserPause(generation: number): boolean;
  setDesiredPlaying(value: boolean): void;
  start(input: ReaderTtsStartInput, desiredPlaying: boolean, timing?: ReaderTtsCapsuleTiming): Promise<void>;
  whenStarted(): Promise<boolean>;
  refreshMediaMetadata?(): void;
}

export interface ReaderTtsStartPage {
  readonly chapter: ReadingSessionChapter;
  readonly startScalar: number;
}

export interface ReaderTtsPauseWitness {
  readonly speechGeneration: number;
  confirm(): void;
}

export interface ReaderTtsPlaybackHost {
  scope(): ReaderTtsPlaybackScope;
  scopeCurrent(scope: ReaderTtsPlaybackScope): boolean;
  state(): ReaderTtsState;
  coordinator(): ReaderTtsPlaybackCoordinator | undefined;
  inputAllowed(): boolean;
  retireBlockedStarts(): void;
  cancelAutoPageStart(): void;
  stopAutoPage(): void;
  initialize(lifecycleToken: number, retry: boolean): Promise<boolean>;
  startPage(): ReaderTtsStartPage | undefined;
  hydrateEntry(chapter: ReadingSessionChapter): Promise<void>;
  startInput(page: ReaderTtsStartPage): ReaderTtsStartInput;
  logFailure(operation: string, error: Error): void;
}

export interface ReaderTtsPlaybackPresentation {
  capture(): ReaderControlPlaybackPresentation;
  beginForStart(): boolean;
  beginForResume(presentation: ReaderControlPlaybackPresentation): boolean | undefined;
  pauseWitness(): ReaderTtsPauseWitness | undefined;
  desiredPlaying(): boolean;
  timing(): ReaderTtsCapsuleTiming | undefined;
  showStatic(presentation: ReaderControlPlaybackPresentation): void;
  observeStart(): void;
  fail(): void;
}

/** One reader's pending play and resume intents. Only the accepted coordinator
 * controls audio and the Core queue. Each deferred callback remains attached
 * to the original reader lifecycle, selection and coordinator where applicable. */
export class ReaderTtsPlaybackOwner {
  private generation: number = 0;
  private pendingStart: boolean = false;
  private resumeIntent: ReaderTtsPlayIntent | undefined = undefined;
  private readonly host: ReaderTtsPlaybackHost;
  private readonly presentation: ReaderTtsPlaybackPresentation;
  private readonly preparation: ReaderTtsPreparation;

  constructor(host: ReaderTtsPlaybackHost, presentation: ReaderTtsPlaybackPresentation, preparation: ReaderTtsPreparation) {
    this.host = host;
    this.presentation = presentation;
    this.preparation = preparation;
  }

  startPending(): boolean { return this.pendingStart; }

  cancelPending(): void {
    this.pendingStart = false;
    this.clearResumePresentation();
    this.generation = this.generation >= Number.MAX_SAFE_INTEGER ? 1 : this.generation + 1;
  }

  clearResumePresentation(): void { this.resumeIntent = undefined; }

  acknowledgeResume(state: ReaderTtsState, capsuleAbsent: () => boolean): ReaderControlPlaybackPresentation | undefined {
    const intent = this.resumeIntent;
    if (intent === undefined || state.status === 'preparing' || state.status === 'resuming' ||
      (state.status === 'playing' && state.audioStarted !== true)) return undefined;
    this.clearResumePresentation();
    return state.status === 'playing' && state.audioStarted === true && capsuleAbsent() && this.isCurrent(intent) ?
      intent.presentation : undefined;
  }

  toggle(): void {
    if (!this.host.inputAllowed()) {
      this.host.retireBlockedStarts();
      return;
    }
    this.cancelPending();
    const intent: ReaderTtsPlayIntent = { generation: this.generation, scope: this.host.scope(),
      presentation: this.presentation.capture(), capsuleFallback: false };
    void this.run(intent);
  }

  private isCurrent(intent: ReaderTtsPlayIntent, speech?: ReaderTtsPlaybackCoordinator): boolean {
    return intent.generation === this.generation && this.host.scopeCurrent(intent.scope) &&
      (speech === undefined || this.host.coordinator() === speech);
  }

  private async run(intent: ReaderTtsPlayIntent): Promise<void> {
    let stage = 'initialize';
    let first = true;
    try {
      while (this.isCurrent(intent)) {
        if (!this.host.inputAllowed()) {
          this.host.retireBlockedStarts();
          return;
        }
        this.host.cancelAutoPageStart();
        const status = this.host.state().status;
        const pause = status === 'playing' || status === 'preparing';
        const resume = status === 'paused' || status === 'interrupted';
        this.pendingStart = !pause && !resume && status !== 'stopping';
        if (first && this.pendingStart) intent.capsuleFallback = this.presentation.beginForStart();
        first = false;
        const prepared = this.preparation.resolved();
        if (!prepared || status === 'unavailable') {
          stage = 'initialize';
          if (!await this.host.initialize(intent.scope.lifecycleToken, prepared)) {
            if (this.isCurrent(intent)) this.failStart();
            return;
          }
          if (this.host.state().status === 'unavailable') {
            if (this.isCurrent(intent)) this.failStart();
            return;
          }
          continue;
        }
        const speech = this.host.coordinator();
        if (speech === undefined) { this.failStart(); return; }
        if (pause) {
          stage = 'pause';
          const witness = this.presentation.pauseWitness();
          await speech.pause();
          if (witness !== undefined && this.isCurrent(intent, speech) && speech.hasConfirmedUserPause(witness.speechGeneration)) {
            witness.confirm();
          }
          return;
        }
        if (resume) {
          stage = 'resume';
          this.host.stopAutoPage();
          if (this.presentation.beginForResume(intent.presentation) === true) this.resumeIntent = intent;
          await speech.resume();
          return;
        }
        if (!this.pendingStart) return;
        const page = this.host.startPage();
        if (page === undefined || !this.host.inputAllowed()) {
          this.host.retireBlockedStarts();
          return;
        }
        if (page.chapter.documentRange !== undefined) {
          stage = 'entry expansion';
          await this.host.hydrateEntry(page.chapter);
          continue;
        }
        stage = 'start';
        this.host.stopAutoPage();
        const desired = this.presentation.desiredPlaying();
        speech.setDesiredPlaying(desired);
        this.pendingStart = false;
        const started = speech.start(this.host.startInput(page), desired, this.presentation.timing());
        if (intent.capsuleFallback) {
          void speech.whenStarted().then((audible: boolean): void => {
            if (audible && this.isCurrent(intent, speech)) this.presentation.showStatic(intent.presentation);
          });
        }
        await started;
        if (this.isCurrent(intent, speech)) this.presentation.observeStart();
        return;
      }
    } catch (error) {
      if (!this.isCurrent(intent)) return;
      this.host.logFailure(stage, error as Error);
      if (stage !== 'pause') this.failStart();
    }
  }

  private failStart(): void {
    this.cancelPending();
    this.presentation.fail();
  }
}
