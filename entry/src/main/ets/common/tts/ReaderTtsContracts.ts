export type ReaderTtsJsonObject = { [key: string]: unknown };

export interface ReaderTtsRuntime {
  request(method: string, params?: ReaderTtsJsonObject): Promise<{ data: ReaderTtsJsonObject }>;
}

export type ReaderTtsChapterRef = {
  // Host-owned position provenance. Core's TTS chapter protocol has no body
  // version fields; these stay on the coordinator's original input/callbacks.
  bodyVersion?: string;
  processingVersion?: string;
  sourceId: string;
  bookId: string;
  chapterIndex: number;
  chapterTitle?: string;
  chapterUrl?: string;
};

export type ReaderTtsSlice = {
  index: number;
  text: string;
  charStart: number;
  charEnd: number;
  paragraphIndex: number;
};

export type ReaderTtsSlicingStrategy = 'paragraph' | 'sentence' | 'paragraph-then-sentence' | 'line-break';

export type ReaderTtsSlicePlan = {
  chapter: ReaderTtsChapterRef;
  strategy: ReaderTtsSlicingStrategy;
  slices: ReaderTtsSlice[];
  sourceCharCount: number;
};

export type ReaderTtsQueueState = 'idle' | 'playing' | 'paused' | 'completed' | 'stopped';
export type ReaderTtsSliceStatus = 'pending' | 'speaking' | 'done' | 'skipped' | 'failed';

export type ReaderTtsQueueSnapshot = {
  state: ReaderTtsQueueState;
  currentSliceIndex?: number;
  totalSlices: number;
  completedSlices: number;
  chapter: ReaderTtsChapterRef;
  sliceStatuses: ReaderTtsSliceStatus[];
  failurePolicy: 'skip' | 'stop';
  consecutiveFailures: number;
  failureLimit: number;
  drainBehavior: 'stop-on-boundary' | 'advance-to-next';
  restartPolicy: 'reset-on-core-restart';
};

export type ReaderTtsCallbackResult = {
  snapshot: ReaderTtsQueueSnapshot;
  callbackDisposition: 'applied' | 'duplicate' | 'stale';
  failureAction?: 'skip' | 'stop';
};

export type ReaderTtsConfig = {
  configId?: number;
  engine?: string;
  rate: number;
  ratePercent?: number;
  pitch: number;
  followSys: boolean;
};

export type ReaderTtsConfigUpdate = {
  engine?: string;
  rate: number;
  ratePercent?: number;
  pitch: number;
  followSys: boolean;
};

export type ReaderTtsChapterTransition = {
  current: ReaderTtsChapterRef;
  next?: ReaderTtsChapterRef;
  drainBehavior: 'stop-on-boundary' | 'advance-to-next';
};
