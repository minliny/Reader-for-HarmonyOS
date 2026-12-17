import type { JsonObject, ReaderCoreResultEvent } from '@reader/core-harmony';
import type { CoverDecodeTransferStore } from '../../platform/reading-resources/CoverDecodeTransferStore';
import { readerCoreRequestTimeoutMs } from '../ReaderCoreRequestTimeout';

/** Narrow runtime port so cover decoding stays independent of page state. */
export interface CoverDecodeRuntimePort {
  request(method: string, params?: JsonObject,
    options?: { timeoutMs?: number; shouldCancel?: () => boolean }): Promise<ReaderCoreResultEvent>;
  supportsCoreCapability?(capability: string): boolean;
}

export interface CoverResolveInput {
  sourceId: string;
  imageUrl: string;
  baseUrl?: string;
  expectedSourceVersion?: string;
  bookId?: string;
  transferId?: string;
}

export interface CoverDirectResult {
  kind: 'direct';
  request: JsonObject;
}

export interface CoverDecodedCover {
  kind: 'decoded';
  transferId: string;
  decoded: true;
  scriptApplied: boolean;
  bytes: Uint8Array;
  fileUri: string;
}

export type CoverResolveResult = CoverDirectResult | CoverDecodedCover;

function requireObject(value: unknown, error: string): JsonObject {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error(error);
  return value as JsonObject;
}

/**
 * Client-side caller for Core `source.imageRequest` + `cover.decode.transfer`.
 * Remote covers whose source declares a non-blank `coverDecodeJs` use the
 * controlled two-stage transfer; every other cover returns the existing
 * direct request descriptor unchanged.
 */
export class CoverDecodeGateway {
  private readonly runtime: CoverDecodeRuntimePort;
  private readonly store: CoverDecodeTransferStore;
  private readonly releasePending: (transferId: string) => void;
  private sequence: number = 0;

  constructor(
    runtime: CoverDecodeRuntimePort,
    store: CoverDecodeTransferStore,
    releasePending: (transferId: string) => void = (): void => {},
  ) {
    this.runtime = runtime;
    this.store = store;
    this.releasePending = releasePending;
  }

  nextTransferId(): string {
    this.sequence += 1;
    return `cover-${Date.now().toString(36)}-${this.sequence}`;
  }

  async resolveCover(input: CoverResolveInput, isCurrent?: () => boolean): Promise<CoverResolveResult> {
    const current = (): boolean => isCurrent?.() !== false;
    if (!current()) throw new Error('COVER_DECODE_CANCELLED');
    if (input.sourceId.trim().length === 0 || input.imageUrl.trim().length === 0) throw new Error('COVER_DECODE_IDENTITY');
    const params: JsonObject = { sourceId: input.sourceId, imageUrl: input.imageUrl };
    if (input.baseUrl !== undefined) params['baseUrl'] = input.baseUrl;
    if (input.expectedSourceVersion !== undefined) params['expectedSourceVersion'] = input.expectedSourceVersion;
    const response = await this.runtime.request('source.imageRequest', params,
      { shouldCancel: (): boolean => !current() });
    if (!current()) throw new Error('COVER_DECODE_CANCELLED');
    const request = requireObject(response.data['request'], 'source.imageRequest returned an invalid request');
    const coverDecodeJs = response.data['coverDecodeJs'];
    if (typeof coverDecodeJs !== 'string' || coverDecodeJs.trim().length === 0) {
      return { kind: 'direct', request };
    }
    return this.decode(input, isCurrent);
  }

  async decode(input: CoverResolveInput, isCurrent?: () => boolean): Promise<CoverDecodedCover> {
    const current = (): boolean => isCurrent?.() !== false;
    if (!current()) throw new Error('COVER_DECODE_CANCELLED');
    if (input.sourceId.trim().length === 0 || input.imageUrl.trim().length === 0) throw new Error('COVER_DECODE_IDENTITY');
    if (this.runtime.supportsCoreCapability !== undefined &&
      !this.runtime.supportsCoreCapability('cover.decode.transfer.v1')) throw new Error('COVER_DECODE_UNSUPPORTED');
    const transferId = input.transferId ?? this.nextTransferId();
    if (transferId.trim().length === 0 || transferId.length > 128) throw new Error('COVER_DECODE_IDENTITY');
    const params: JsonObject = { sourceId: input.sourceId, imageUrl: input.imageUrl, transferId };
    if (input.baseUrl !== undefined) params['baseUrl'] = input.baseUrl;
    if (input.bookId !== undefined) params['bookId'] = input.bookId;
    if (input.expectedSourceVersion !== undefined) params['expectedSourceVersion'] = input.expectedSourceVersion;
    try {
      const response = await this.runtime.request('cover.decode.transfer', params,
        { timeoutMs: readerCoreRequestTimeoutMs('cover.decode.transfer'), shouldCancel: (): boolean => !current() });
      if (!current()) throw new Error('COVER_DECODE_CANCELLED');
      const data = response.data;
      const decoded = data['decoded'];
      const returnedId = data['transferId'];
      const byteCount = data['bytes'];
      const scriptApplied = data['scriptApplied'];
      if (decoded !== true || returnedId !== transferId || typeof scriptApplied !== 'boolean' ||
        typeof byteCount !== 'number' || !Number.isSafeInteger(byteCount) || byteCount < 1) {
        throw new Error('COVER_DECODE_RECEIPT');
      }
      const stored = await this.store.load(transferId, current);
      if (stored === undefined || stored.bytes.length !== byteCount) throw new Error('COVER_DECODE_RECEIPT');
      return { kind: 'decoded', transferId, decoded: true, scriptApplied, bytes: stored.bytes, fileUri: stored.fileUri };
    } catch (error) {
      await this.store.forget(transferId);
      throw error;
    } finally {
      this.releasePending(transferId);
    }
  }

  /** Release a decoded cover file after its caller has rendered or cached it. */
  async release(transferId: string): Promise<void> {
    await this.store.forget(transferId);
  }
}
