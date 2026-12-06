import type { LocalReadingAnchor, LocalReadingLayout } from '../../../common/reading/LocalReadingFlowTypes';
import type { ReadingHostDeps, ReadingTtsPort, ReadingWindowInteractionPort } from './ReadingHostDeps';
import type {
  ChapterPaginationResult,
  ReadingSessionSnapshot,
  TurnPresentationEvent,
} from './ReadingSessionContractsV2';
import type { ReadingTtsSessionHook } from './ReadingSessionCoordinator';

export interface TtsUtteranceSlice {
  readonly startOffset: number;
  readonly endOffset: number;
  readonly text: string;
}

export interface ReadingTtsCoordinatorBridge {
  getSnapshot(): Readonly<ReadingSessionSnapshot>;
  subscribe(listener: (snapshot: Readonly<ReadingSessionSnapshot>) => void): () => void;
  getChapterSpeechText(chapterIndex: number): string | undefined;
  onNativeFramePresented(event: TurnPresentationEvent): void;
  requestAdjacentChapter(direction: 'prev' | 'next'): Promise<ChapterPaginationResult | undefined>;
}

export interface ReadingTtsControllerV2Options {
  readonly coordinator: ReadingTtsCoordinatorBridge;
  readonly ttsPort: ReadingTtsPort;
  readonly layoutProvider: () => LocalReadingLayout;
  readonly windowPort?: ReadingWindowInteractionPort;
  readonly segmentSize?: number;
  readonly idFactory?: () => string;
}

const DEFAULT_SEGMENT_SIZE = 200;

export function sliceChapterSpeechUtterances(
  text: string,
  segmentSize: number = DEFAULT_SEGMENT_SIZE,
): TtsUtteranceSlice[] {
  const safeSize = Math.max(20, segmentSize);
  if (text.length === 0) return [];
  const slices: TtsUtteranceSlice[] = [];
  let offset = 0;
  while (offset < text.length) {
    const end = Math.min(text.length, offset + safeSize);
    slices.push({
      startOffset: offset,
      endOffset: end,
      text: text.slice(offset, end),
    });
    offset = end;
  }
  return slices;
}

/**
 * Self-contained TTS playback controller subscribing to `ReadingSessionCoordinator`, reading speech text
 * via `getChapterSpeechText`, enforcing privacy admission via `ReadingTtsPort`, and reporting progress
 * back through `coordinator.onNativeFramePresented(..., trigger: 'tts')`.
 */
export class ReadingTtsControllerV2 implements ReadingTtsSessionHook {
  private readonly coordinator: ReadingTtsCoordinatorBridge;
  private readonly ttsPort: ReadingTtsPort;
  private readonly windowPort: ReadingWindowInteractionPort | undefined;
  private readonly layoutProvider: () => LocalReadingLayout;
  private readonly segmentSize: number;
  private readonly idFactory: () => string;

  private unsubscribeSnapshot: (() => void) | undefined;
  private utterances: TtsUtteranceSlice[] = [];
  private activeChapterIndex: number = 0;
  private activeChapterTitle: string = '';
  private activeBodyVersion: string | undefined;
  private activeProcessingVersion: string | undefined;
  private activeChapterLength: number = 0;
  private utteranceIndex: number = 0;
  private rate: number = 1;
  private seq: number = 0;
  private generation: number = 0;
  private disposed: boolean = false;
  private playing: boolean = false;

  constructor(options: ReadingTtsControllerV2Options) {
    this.coordinator = options.coordinator;
    this.ttsPort = options.ttsPort;
    this.windowPort = options.windowPort;
    this.layoutProvider = options.layoutProvider;
    this.segmentSize = options.segmentSize ?? DEFAULT_SEGMENT_SIZE;
    this.idFactory = options.idFactory ?? ((): string => {
      this.seq += 1;
      return `tts-turn-${this.seq}`;
    });
  }

  isPlaying(): boolean {
    return this.playing;
  }

  getUtteranceIndex(): number {
    return this.utteranceIndex;
  }

  async start(rate: number = 1): Promise<void> {
    if (this.disposed) return;
    this.generation += 1;
    const gen = this.generation;
    const admitted = await this.ttsPort.isPrivacyAdmitted();
    if (!admitted) {
      throw new Error('TTS_PRIVACY_DENIED');
    }
    if (this.disposed || gen !== this.generation) return;

    this.rate = rate;
    const snap = this.coordinator.getSnapshot();
    const speechText = this.coordinator.getChapterSpeechText(snap.currentChapterIndex);
    if (speechText === undefined || speechText.length === 0) {
      throw new Error('TTS_CHAPTER_TEXT_UNAVAILABLE');
    }

    if (this.unsubscribeSnapshot === undefined) {
      this.unsubscribeSnapshot = this.coordinator.subscribe((): void => {
        if (this.coordinator.getSnapshot().phase === 'disposing') {
          this.playing = false;
        }
      });
    }

    const startOffset = snap.activeAnchor?.chapterOffset ?? 0;
    this.bindChapterSpeech(
      snap.currentChapterIndex,
      '',
      snap.activeAnchor?.bodyVersion,
      snap.activeAnchor?.processingVersion,
      speechText,
      startOffset,
    );
    this.playing = true;
    void this.windowPort?.setKeepScreenOn?.(true).catch((): void => {
      // Keep-screen-on is an advisory window hint during speech playback.
    });
    await this.speakCurrentUtterance(gen);
  }

  async stepNextUtterance(): Promise<boolean> {
    if (this.disposed || !this.playing) return false;
    const gen = this.generation;
    if (this.utteranceIndex + 1 < this.utterances.length) {
      this.utteranceIndex += 1;
      await this.speakCurrentUtterance(gen);
      return true;
    }

    const nextChapter = await this.coordinator.requestAdjacentChapter('next');
    if (this.disposed || gen !== this.generation || !this.playing || nextChapter === undefined) {
      this.playing = false;
      return false;
    }

    this.bindChapterSpeech(
      nextChapter.chapterIndex,
      nextChapter.chapterTitle,
      nextChapter.bodyVersion,
      nextChapter.processingVersion,
      nextChapter.content,
      0,
    );
    if (this.utterances.length === 0) {
      this.playing = false;
      return false;
    }
    await this.speakCurrentUtterance(gen);
    return true;
  }

  async pause(): Promise<void> {
    this.generation += 1;
    this.playing = false;
    void this.windowPort?.setKeepScreenOn?.(false).catch((): void => {
      // Window hint cleanup on pause must stay non-fatal.
    });
    await this.ttsPort.pause();
  }

  async pauseAndDispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    this.generation += 1;
    this.playing = false;
    if (this.unsubscribeSnapshot !== undefined) {
      this.unsubscribeSnapshot();
      this.unsubscribeSnapshot = undefined;
    }
    void this.windowPort?.setKeepScreenOn?.(false).catch((): void => {
      // Window hint cleanup on teardown must stay non-fatal.
    });
    await this.ttsPort.stopAndReleaseSession();
  }

  private bindChapterSpeech(
    chapterIndex: number,
    chapterTitle: string,
    bodyVersion: string | undefined,
    processingVersion: string | undefined,
    text: string,
    initialOffset: number,
  ): void {
    this.activeChapterIndex = chapterIndex;
    this.activeChapterTitle = chapterTitle;
    this.activeBodyVersion = bodyVersion;
    this.activeProcessingVersion = processingVersion;
    this.activeChapterLength = Math.max(1, text.length);
    this.utterances = sliceChapterSpeechUtterances(text, this.segmentSize);
    const matched = this.utterances.findIndex(
      (slice): boolean => slice.endOffset > initialOffset,
    );
    this.utteranceIndex = matched >= 0 ? matched : 0;
  }

  private async speakCurrentUtterance(gen: number): Promise<void> {
    const slice = this.utterances[this.utteranceIndex];
    if (slice === undefined) return;
    await this.ttsPort.speak(slice.text, this.rate);
    if (this.disposed || gen !== this.generation || !this.playing) return;

    const snap = this.coordinator.getSnapshot();
    const anchor: LocalReadingAnchor = {
      chapterIndex: this.activeChapterIndex,
      chapterOffset: slice.startOffset,
      chapterProgress: Math.min(1, Math.max(0, slice.endOffset / this.activeChapterLength)),
      bodyVersion: this.activeBodyVersion,
      processingVersion: this.activeProcessingVersion,
    };
    this.coordinator.onNativeFramePresented({
      turnOperationId: this.idFactory(),
      chapterIndex: this.activeChapterIndex,
      pageIndex: snap.currentChapterIndex === this.activeChapterIndex ? snap.currentPageIndex : 0,
      totalPages: Math.max(1, snap.totalPages),
      anchor,
      layout: this.layoutProvider(),
      chapterTitle: this.activeChapterTitle.length > 0 ? this.activeChapterTitle : undefined,
      trigger: 'tts',
    });
  }
}

export function createReadingTtsControllerFromHostDeps(options: {
  readonly coordinator: ReadingTtsCoordinatorBridge;
  readonly hostDeps: ReadingHostDeps;
  readonly layoutProvider: () => LocalReadingLayout;
  readonly segmentSize?: number;
  readonly idFactory?: () => string;
}): ReadingTtsControllerV2 {
  return new ReadingTtsControllerV2({
    coordinator: options.coordinator,
    ttsPort: options.hostDeps.tts,
    windowPort: options.hostDeps.windowAndInteraction,
    layoutProvider: options.layoutProvider,
    segmentSize: options.segmentSize,
    idFactory: options.idFactory,
  });
}
