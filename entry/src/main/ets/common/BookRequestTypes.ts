import type { JsonObject, ReaderCoreResultEvent, RequestOptions } from '@reader/core-harmony';

export class BookRequestNotDispatchedError extends Error {}

const preDispatchReadableAddErrors = new WeakSet<object>();

export function markPreDispatchReadableAddFailure(error: unknown): void {
  if (error !== null && typeof error === 'object') preDispatchReadableAddErrors.add(error);
}

export function isPreDispatchReadableAddFailure(error: unknown): boolean {
  return error !== null && typeof error === 'object' && preDispatchReadableAddErrors.has(error);
}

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
  /** Lets a foreground waiter advance this exact request while it is queued. */
  onQueued?: (promote: () => void) => void;
  onCoreAccepted?: (requestId: number) => void;
  /** Observes network stages explicitly identified by a Core diagnostic request. */
  onSourceCheckStage?: (stage: string) => void;
}
