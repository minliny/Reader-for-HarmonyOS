import type { JsonObject, ReaderCoreResultEvent, RequestOptions } from '@reader/core-harmony';

export type BookRequestPriority = 'foreground' | 'search' | 'background';
export type BookRequestExecutor = (
  method: string,
  params: JsonObject,
  options: BookRequestOptions,
) => Promise<ReaderCoreResultEvent>;

export interface BookRequestOptions extends RequestOptions {
  /** Page visibility delays queued work without invalidating its query. */
  canDispatch?: () => boolean;
  /** Additional validity of this consumer, including source/session lifetime. */
  canContinue?: () => boolean;
  /** Called at the executor boundary, including a join to an already started request. */
  onDispatch?: () => void;
  /** Observes network stages explicitly identified by a Core diagnostic request. */
  onSourceCheckStage?: (stage: string) => void;
}
