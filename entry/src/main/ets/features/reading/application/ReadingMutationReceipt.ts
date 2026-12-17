import type { ReadingImageClearScope, ReadingImageResourcesPort } from '../../../common/reading/ReadingFlowTypes';
import { ReaderCoreRequestError, isReaderCoreTransactionPendingError, type JsonObject, type ReaderCoreResultEvent } from '@reader/core-harmony';
import type { ReaderOperationRuntimePort } from '../../../common/ReaderRuntimeOwnerPort';
import type { ReaderWriteEvidence } from '../../../app/ReaderWriteEvidence';
import { BookRequestNotDispatchedError } from '../../../common/BookRequestTypes';

export type ReadingMutationMethod = 'bookmark.create' | 'bookmark.delete' | 'cache.clear';
export interface ReadingOperationBinding { operationId: string; sequence: number; payloadFingerprint: string; }
export interface ReadingQualifiedReceipt { binding: ReadingOperationBinding; phase: 'committed' | 'settled'; data: JsonObject; }

export function operationObject(value: unknown): JsonObject {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    throw new Error('操作结果格式无效');
  return value as JsonObject;
}

export function operationBinding(value: unknown): ReadingOperationBinding {
  const binding = operationObject(value);
  const { operationId, sequence, payloadFingerprint } = binding;
  if (typeof operationId !== 'string' || typeof sequence !== 'number' || !Number.isSafeInteger(sequence) || sequence <= 0 ||
    typeof payloadFingerprint !== 'string' || !/^[0-9a-f]{64}$/.test(payloadFingerprint))
    throw new Error('操作结果标识无效');
  return { operationId, sequence, payloadFingerprint };
}

function sameOperationBinding(a: ReadingOperationBinding, b: ReadingOperationBinding): boolean {
  return a.operationId === b.operationId && a.sequence === b.sequence && a.payloadFingerprint === b.payloadFingerprint;
}

export function isReadingNoExecution(error: unknown, domain: 'bookmark' | 'cacheClear'): boolean {
  if (isReaderCoreTransactionPendingError(error)) return true;
  if (!(error instanceof ReaderCoreRequestError)) return false;
  const details = error.event.error.details;
  return details?.['nonExecution'] === true && (details['domain'] === domain || details['domain'] === 'reading');
}

export function readingReceiptPrefix(method: ReadingMutationMethod): string {
  return method === 'cache.clear' ? 'cache.clear.operation' : 'bookmark.operation';
}

export function readingAdmissionConflict(error: unknown, domain: 'bookmark' | 'cacheClear'): boolean {
  if (!(error instanceof ReaderCoreRequestError) || !isReadingNoExecution(error, domain)) return false;
  const reason = error.event.error.details?.['reason'];
  return reason === 'busy' || reason === 'sequence_conflict';
}

export async function settleReadingReceipt(runtime: ReaderOperationRuntimePort, operation: string,
  binding: ReadingOperationBinding, current: (() => boolean) | undefined): Promise<void> {
  const { data } = await runtime.request(`${operation}.settle`, { ...binding }, { canDispatch: current });
  if (data['phase'] !== 'settled' || !sameOperationBinding(binding, operationBinding(data['binding'])))
    throw new Error('历史操作结清失败');
}

/** Close only exact, previously committed metadata to release Core admission. */
export async function readReadingMutationSequence(runtime: ReaderOperationRuntimePort, method: ReadingMutationMethod,
  current: (() => boolean) | undefined, preserve?: (binding: ReadingOperationBinding) => Promise<void>): Promise<number> {
  const operation = readingReceiptPrefix(method);
  const options = { canDispatch: current };
  const rawHead = (await runtime.request(`${operation}.query`, {}, options)).data['head'];
  if (rawHead === null) return 0;
  const head = operationBinding(rawHead);
  const rawReceipt = (await runtime.request(`${operation}.query`, { operationId: head.operationId }, options)).data['receipt'];
  if (rawReceipt === null) return head.sequence;
  const receipt = operationObject(rawReceipt);
  if (!sameOperationBinding(head, operationBinding(receipt['binding'])) ||
    (receipt['phase'] !== 'committed' && receipt['phase'] !== 'settled'))
    throw new Error('历史操作标识核对失败');
  const scope = preserve === undefined ? undefined : operationObject(receipt['result'])['scope'];
  if (scope === 'book' || scope === 'chapter') await preserve?.(head);
  if (receipt['phase'] === 'committed') await settleReadingReceipt(runtime, operation, head, current);
  return head.sequence;
}

/** Baseline CRUD for authority-free callers. Production reading hosts install the exact receipt owner. */
export async function requestReadingMutation(runtime: ReaderOperationRuntimePort, method: ReadingMutationMethod,
  params: JsonObject, current: (() => boolean) | undefined, evidence?: ReaderWriteEvidence): Promise<JsonObject> {
  if (current?.() === false) throw new Error('操作已取消');
  let dispatched = false;
  let result: ReaderCoreResultEvent;
  try {
    result = await runtime.request(method, params, {
      canDispatch: current, onDispatch: (): void => { dispatched = true; evidence?.dispatched(); },
    });
  } catch (error) {
    if (error instanceof BookRequestNotDispatchedError && dispatched) evidence?.rejectedBeforeExecution();
    throw error;
  }
  if (!dispatched) evidence?.dispatched();
  return result.data;
}

export async function finishReadingImageClear(images: ReadingImageResourcesPort, scope: ReadingImageClearScope,
  current: () => boolean, files?: string[]): Promise<void> {
  if (!current()) throw new Error('图片清理作用域已切换');
  if (files !== undefined) {
    if (images.clearCapturedFiles === undefined) throw new Error('图片清理资产未绑定');
    await images.clearCapturedFiles(scope, files, current);
  } else if (scope.chapterIndex === undefined) await images.clearOfflineBookImages(scope.sourceId, scope.bookId, scope.manga);
  else await images.storage.clearChapter(scope.sourceId, scope.bookId, scope.chapterIndex);
}
