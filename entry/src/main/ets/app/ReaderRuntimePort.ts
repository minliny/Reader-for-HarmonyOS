import type { JsonObject, ReaderCoreResultEvent, RequestOptions } from '@reader/core-harmony';
import type { BookRequestOptions } from './BookRequestScheduler';

export interface ReaderRuntimeRequestPort {
  request(method: string, params?: JsonObject, options?: BookRequestOptions): Promise<ReaderCoreResultEvent>;
  requestBook(
    method: string,
    params?: JsonObject,
    options?: RequestOptions,
    priority?: 'foreground' | 'background',
  ): Promise<ReaderCoreResultEvent>;
  readPreparedEntryAsync(params: JsonObject): Promise<JsonObject>;
  supportsCoreCapability(capability: string): boolean;
}

let getCurrentRequestPortFn: (() => ReaderRuntimeRequestPort) | undefined;
let isCurrentRequestPortFn: ((candidate: object) => boolean) | undefined;

export function registerRuntimeRequestPort(
  getCurrent: () => ReaderRuntimeRequestPort,
  isCurrent?: (candidate: object) => boolean,
): void {
  getCurrentRequestPortFn = getCurrent;
  isCurrentRequestPortFn = isCurrent;
}

export function currentRuntimeRequestPort(): ReaderRuntimeRequestPort {
  if (getCurrentRequestPortFn === undefined) {
    throw new Error('ReaderRuntimeOwner must be installed by EntryAbility');
  }
  return getCurrentRequestPortFn();
}

export function isCurrentRuntimeRequestPort(candidate: object): boolean {
  return isCurrentRequestPortFn !== undefined && isCurrentRequestPortFn(candidate);
}
