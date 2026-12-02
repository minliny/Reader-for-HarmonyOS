import type { ReaderControlPlaybackProfileReceipt } from './ReaderControlPlaybackProfile';

export interface ReaderControlPlaybackSourceMinimum {
  readonly required: boolean;
  readonly receipt: ReaderControlPlaybackProfileReceipt | undefined;
}
