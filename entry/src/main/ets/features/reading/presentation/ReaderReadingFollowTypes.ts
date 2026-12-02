export type ReaderPageTurnOrigin = 'manual' | 'autoTimer' | 'ttsFollow';

export interface ReaderTtsFollowScope {
  sourceId: string;
  bookId: string;
  lifecycleToken: number;
}

/** A UI navigation lease, independent of the audio transport and cached pages. */
export interface ReaderTtsFollowLease extends ReaderTtsFollowScope {
  generation: number;
  sessionGeneration: number;
  positionGeneration: number;
}
