import type { JsonObject, ReaderCoreErrorEvent, ReaderCoreResultEvent } from '@reader/core-harmony';
import { BookRequestNotDispatchedError, type BookRequestOptions } from '../../../common/BookRequestTypes';
import { AsyncSerialLane } from '../../../common/AsyncSerialLane';
import { encodeReaderDirectoryTargetProof } from '../../../common/reading/ReaderDirectoryTargetProof';
import { appendExpectedPositionVersions } from '../../../common/reading/RemoteReadingPositionMigration';
import {
  classifyRemoteReadingCommandFailure, readingLocationLayoutError, readingLocationLayoutParams,
  readingLocationReflow, RemoteReadingGatewayError, type RemoteReadingErrorCode, type RemoteReadingIdentity,
} from '../../../common/reading/RemoteReadingContract';
import {
  LOCAL_SOURCE_ID, type LocalReadingAnchor, type LocalReadingAtomicResolution, type LocalReadingLayout,
  type LocalReadingProgress, type LocalReadingProgressState, type LocalReadingProgressUpdate, type LocalReadingResolvedLocation,
  type ReadingProgressOperationQueryResult,
} from '../../../common/reading/LocalReadingFlowTypes';
import type { ReadingGatewayRuntime } from './ReadingGatewayRuntime';

export type ReadingProgressSettlement =
  | {
      readonly kind: 'committed';
      readonly operationId: string;
      readonly progressRevision?: string;
      readonly anchor: LocalReadingAnchor;
      readonly progress: LocalReadingProgress;
      readonly replayed: boolean;
      readonly settledAt: number;
    }
  | {
      readonly kind: 'rejected';
      readonly operationId: string;
      readonly error: Error;
      readonly reason?: string;
    }
  | {
      readonly kind: 'unknown';
      readonly operationId: string;
      readonly anchor: LocalReadingAnchor;
      readonly reason: string;
      readonly error: Error;
      readonly settledAt: number;
    };

type PositionCommand = 'reading.progress.get' | 'reading.progress.update' | 'reading.progress.operation.query' | 'reader.location.resolve';
interface ReadingPosition {
  chapterIndex: number;
  chapterOffset: number;
  chapterProgress: number;
}

export interface ReadingPositionSaveRequest {
  readonly identity: RemoteReadingIdentity;
  readonly anchor: LocalReadingAnchor;
  readonly layout: LocalReadingLayout;
  readonly chapterTitle?: string;
  readonly operationId: string;
  readonly expectedProgressRevision?: string;
  readonly current?: () => boolean;
  readonly dispatch?: BookRequestOptions;
}

/** Shared Core position protocol. The source scopes validation and dispatch; each caller owns its serial lane. */
export class ReadingPositionGateway {
  private readonly runtime: ReadingGatewayRuntime;
  private readonly lane: AsyncSerialLane = new AsyncSerialLane();

  constructor(runtime: ReadingGatewayRuntime) {
    this.runtime = runtime;
  }

  runSerial(operation: () => Promise<void>): Promise<void> {
    return this.lane.enqueue(operation);
  }

  async read(identity: RemoteReadingIdentity, current?: () => boolean): Promise<LocalReadingProgressState> {
    const command: PositionCommand = 'reading.progress.get';
    const remote = identity.sourceId !== LOCAL_SOURCE_ID;
    const data = await this.request(command, { sourceId: identity.sourceId, bookId: identity.bookId }, remote, current);
    const revision = this.text(data, 'progressRevision', command, remote, true);
    if (this.runtime.supportsCoreCapability?.('reading.progress.compareAndSet.v1') === true && !revision)
      throw new Error('READING_PROGRESS_REVISION_MISSING');
    const found = data['found'];
    if (typeof found !== 'boolean') this.fail(remote, 'invalidResponse', command + ' returned invalid found', command);
    if (!found && data['progress'] !== null)
      this.fail(remote, 'invalidResponse', command + ' returned progress for a missing row', command);
    const version = revision === undefined ? {} : { progressRevision: revision };
    const pendingRestore = data['pendingRestore'];
    const pendingRestoreUnverified = pendingRestore !== null && typeof pendingRestore === 'object' && !Array.isArray(pendingRestore) &&
      (pendingRestore as JsonObject)['currentProgressUnverified'] === true;
    if (!found) {
      return pendingRestoreUnverified
        ? { kind: 'missing', ...version, pendingRestoreUnverified: true }
        : { kind: 'missing', ...version };
    }
    return { kind: 'restored', ...version, progress: { ...this.decodeProgress(data['progress'], identity, command), ...version } };
  }

  async resolve(identity: RemoteReadingIdentity, title: string | undefined, anchor: LocalReadingAnchor,
    layout: LocalReadingLayout, current?: () => boolean): Promise<LocalReadingResolvedLocation> {
    const command: PositionCommand = 'reader.location.resolve';
    const remote = identity.sourceId !== LOCAL_SOURCE_ID;
    if (title !== undefined && typeof title !== 'string')
      this.fail(remote, 'invalidInput', 'chapterTitle must be a string when provided');
    this.validatePosition(anchor, remote, remote ? 'anchor.' : '');
    this.validateLayout(layout, remote);
    const params: JsonObject = { sourceId: identity.sourceId, bookId: identity.bookId, chapterIndex: anchor.chapterIndex };
    this.attachLayout(params, anchor, layout, title);
    const data = await this.request(command, params, remote, current);
    if (data['resolved'] !== true) this.fail(remote, 'invalidResponse', command + ' did not confirm resolution', command);
    const context = command + ' canonicalLocation';
    const canonical = this.object(data['canonicalLocation'], context, remote);
    if (this.requiredText(canonical, 'bookId', context, remote) !== identity.bookId)
      this.fail(remote, 'identityMismatch', command + ' returned a mismatched bookId', command);
    const position = this.position(canonical, context, remote);
    if (position.chapterIndex !== anchor.chapterIndex || position.chapterOffset !== anchor.chapterOffset)
      this.fail(remote, 'identityMismatch', command + ' returned a different primary anchor', command);
    const reflow = readingLocationReflow(this.object(data['reflow'], command + ' reflow', remote));
    if (reflow === undefined) this.fail(remote, 'invalidResponse', command + ' returned an unsupported reflow rule', command);
    return { bookId: identity.bookId, ...position,
      locationRevision: this.requiredText(canonical, 'locationRevision', context, remote),
      resolverVersion: this.requiredText(data, 'resolverVersion', command, remote), reflow };
  }

  async write(identity: RemoteReadingIdentity, update: LocalReadingProgressUpdate, current?: () => boolean,
    resolution?: LocalReadingAtomicResolution, dispatch?: BookRequestOptions, transactionId?: string): Promise<LocalReadingProgress> {
    const command: PositionCommand = 'reading.progress.update';
    const remote = identity.sourceId !== LOCAL_SOURCE_ID;
    let params: JsonObject;
    try {
      params = this.prepareWrite(identity, update, remote, resolution, transactionId);
    } catch (error) {
      throw new BookRequestNotDispatchedError((error as Error).message);
    }
    const data = await this.request(command, params, remote, current, dispatch);
    if (data['stored'] !== true) this.fail(remote, 'invalidResponse', command + ' did not confirm storage', command);
    const stored = this.decodeProgress(data, identity, command);
    if (resolution !== undefined && stored.locationRevision === undefined)
      this.fail(remote, 'invalidResponse', command + ' did not resolve a canonical location', command);
    // Core may keep a newer row. Qualify the exact receipt before advancing the session's progress.
    if (stored.chapterIndex !== update.chapterIndex || stored.chapterOffset !== update.chapterOffset ||
      (remote && stored.chapterProgress !== update.chapterProgress) ||
      (params['expectedBodyVersion'] !== undefined && stored.bodyVersion !== params['expectedBodyVersion']) ||
      (params['expectedProcessingVersion'] !== undefined && stored.processingVersion !== params['expectedProcessingVersion']) ||
      (update.locationRevision !== undefined && stored.locationRevision !== update.locationRevision))
      this.fail(remote, 'identityMismatch', command + ' retained a different current progress row', command);
    if (update.operationId !== undefined) this.assertOperationReceipt(stored, update.operationId);
    if (transactionId !== undefined) {
      if (data['transactionId'] !== transactionId || data['sourceSwitchFinalized'] !== true)
        this.fail(remote, 'invalidResponse', command + ' did not atomically finalize the source switch', command);
      if (dispatch !== undefined && !stored.progressRevision?.trim())
        this.fail(remote, 'invalidResponse', 'source canonical ACK has no exact progress revision', command);
    }
    return stored;
  }

  /** Core owns the receipt. A transport or decoding failure requires an operation query. */
  async save(request: ReadingPositionSaveRequest): Promise<ReadingProgressSettlement> {
    try {
      const stored = await this.write(
        request.identity,
        {
          deviceId: request.anchor.deviceId,
          directoryTargetProof: request.anchor.directoryTargetProof,
          expectedProgressRevision: request.expectedProgressRevision,
          expectedBodyVersion: request.anchor.bodyVersion,
          expectedProcessingVersion: request.anchor.processingVersion,
          chapterIndex: request.anchor.chapterIndex,
          chapterOffset: request.anchor.chapterOffset,
          chapterProgress: request.anchor.chapterProgress,
          locationRevision: request.anchor.retainedProgressReceipt?.locationRevision,
          operationId: request.operationId,
        },
        request.current,
        { anchor: request.anchor, layout: request.layout, chapterTitle: request.chapterTitle },
        request.dispatch,
      );
      return this.committed(request, stored, stored.operationReplayed === true);
    } catch (error) {
      const failure = readingProgressWriteFailure(error);
      const nonExecution = readingProgressWriteDidNotExecute(error);
      if (error instanceof BookRequestNotDispatchedError || failure?.code === 'INVALID_PARAMS' || nonExecution) {
        return { kind: 'rejected', operationId: request.operationId, error: error as Error,
          reason: nonExecution && failure?.code !== 'INVALID_PARAMS' ? 'NON_EXECUTION' :
            failure?.details?.['reason'] as string | undefined };
      }
      if (request.current?.() !== false) {
        try {
          const receipt = await this.reconcileSave(request);
          if (receipt !== undefined) return receipt;
        } catch (_) {
          // Keep the original failure and the exact submitted request for reconciliation.
        }
      }
      return {
        kind: 'unknown', operationId: request.operationId, anchor: request.anchor, error: error as Error,
        reason: error instanceof Error ? error.message : 'READING_POSITION_SAVE_UNKNOWN', settledAt: Date.now(),
      };
    }
  }

  async reconcileSave(request: ReadingPositionSaveRequest): Promise<ReadingProgressSettlement | undefined> {
    const queried = await this.queryOperation(request.identity, request.operationId, request.current);
    const receipt = queried.receipt;
    if (receipt === undefined) return undefined;
    const stored = receipt.result;
    const anchor = request.anchor;
    if (stored.chapterIndex !== anchor.chapterIndex || stored.chapterOffset !== anchor.chapterOffset ||
      (request.identity.sourceId !== LOCAL_SOURCE_ID && stored.chapterProgress !== anchor.chapterProgress) ||
      (anchor.bodyVersion !== undefined && stored.bodyVersion !== anchor.bodyVersion) ||
      (anchor.processingVersion !== undefined && stored.processingVersion !== anchor.processingVersion) ||
      (anchor.retainedProgressReceipt?.locationRevision !== undefined &&
        stored.locationRevision !== anchor.retainedProgressReceipt.locationRevision)) {
      return { kind: 'rejected', operationId: request.operationId, reason: 'READING_PROGRESS_OPERATION_SUPERSEDED',
        error: new Error('READING_PROGRESS_OPERATION_TARGET_MISMATCH') };
    }
    return this.committed(request, stored, true);
  }

  private committed(request: ReadingPositionSaveRequest, progress: LocalReadingProgress,
    replayed: boolean): ReadingProgressSettlement {
    return { kind: 'committed', operationId: request.operationId, anchor: request.anchor, progress,
      progressRevision: progress.progressRevision, replayed, settledAt: Date.now() };
  }

  private assertOperationReceipt(progress: LocalReadingProgress, operationId: string): void {
    if (progress.operationId !== operationId || !progress.progressRevision?.trim()) {
      throw new Error('READING_PROGRESS_OPERATION_RECEIPT_MISMATCH');
    }
  }

  async queryOperation(identity: RemoteReadingIdentity, operationId: string,
    current?: () => boolean): Promise<ReadingProgressOperationQueryResult> {
    const command: PositionCommand = 'reading.progress.operation.query';
    const remote = identity.sourceId !== LOCAL_SOURCE_ID;
    this.validateOperationId(operationId, remote, command);
    const data = await this.request(command, {
      sourceId: identity.sourceId,
      bookId: identity.bookId,
      operationId,
    }, remote, current);
    const status = data['status'];
    if (status === 'not_found') {
      return { status: 'not_found' };
    }
    if (status !== 'committed') {
      this.fail(remote, 'invalidResponse', command + ' returned invalid status', command);
    }
    const rawReceipt = this.object(data['receipt'], command + ' receipt', remote);
    const receiptSourceId = this.requiredText(rawReceipt, 'sourceId', command + ' receipt', remote);
    const receiptBookId = this.requiredText(rawReceipt, 'bookId', command + ' receipt', remote);
    const receiptOpId = this.requiredText(rawReceipt, 'operationId', command + ' receipt', remote);
    if (receiptSourceId !== identity.sourceId || receiptBookId !== identity.bookId || receiptOpId !== operationId) {
      this.fail(remote, 'identityMismatch', command + ' returned a mismatched receipt identity', command);
    }
    const sequence = this.number(rawReceipt, 'sequence', command + ' receipt', remote, Number.MAX_SAFE_INTEGER, true);
    const committedRevision = this.requiredText(rawReceipt, 'committedRevision', command + ' receipt', remote);
    const committedAtRaw = rawReceipt['committedAt'];
    if (typeof committedAtRaw !== 'number' || !Number.isSafeInteger(committedAtRaw)) {
      this.fail(remote, 'invalidResponse', command + ' receipt returned invalid committedAt', command);
    }
    const result = this.decodeProgress(rawReceipt['result'], identity, command);
    this.assertOperationReceipt(result, operationId);
    if (result.progressRevision !== committedRevision) throw new Error('READING_PROGRESS_OPERATION_REVISION_MISMATCH');
    return {
      status: 'committed',
      receipt: {
        sourceId: receiptSourceId,
        bookId: receiptBookId,
        operationId: receiptOpId,
        sequence,
        committedRevision,
        committedAt: committedAtRaw,
        result,
      },
    };
  }

  private prepareWrite(identity: RemoteReadingIdentity, update: LocalReadingProgressUpdate,
    remote: boolean, resolution?: LocalReadingAtomicResolution, transactionId?: string): JsonObject {
    const command: PositionCommand = 'reading.progress.update';
    this.validatePosition(update, remote, remote ? 'update.' : '');
    this.nonBlank(update.locationRevision, 'locationRevision', remote);
    if (resolution !== undefined) {
      this.validatePosition(resolution.anchor, remote, 'resolution.anchor.');
      this.validateLayout(resolution.layout, remote);
      if (resolution.anchor.chapterIndex !== update.chapterIndex || resolution.anchor.chapterOffset !== update.chapterOffset ||
        resolution.anchor.chapterProgress !== update.chapterProgress)
        this.fail(remote, 'invalidInput', 'atomic progress resolution must match the progress update anchor', command);
    }
    if (transactionId !== undefined) {
      this.nonBlank(transactionId, 'sourceSwitchTransactionId', remote);
      if (update.locationRevision === undefined && resolution === undefined)
        this.fail(remote, 'invalidResponse', 'source switch finalization requires canonical locationRevision', command);
    }
    const params: JsonObject = { sourceId: identity.sourceId, bookId: identity.bookId, chapterIndex: update.chapterIndex,
      chapterOffset: update.chapterOffset, chapterProgress: update.chapterProgress };
    this.nonBlank(update.deviceId, 'deviceId', remote);
    if (update.deviceId !== undefined) params['deviceId'] = update.deviceId;
    const directoryTargetProof = update.directoryTargetProof ?? resolution?.anchor.directoryTargetProof;
    if (directoryTargetProof !== undefined)
      params['directoryTargetProof'] = encodeReaderDirectoryTargetProof(directoryTargetProof);
    appendExpectedPositionVersions(params, update.expectedBodyVersion ?? resolution?.anchor.bodyVersion,
      update.expectedProcessingVersion ?? resolution?.anchor.processingVersion);
    this.nonBlank(update.expectedProgressRevision, 'expectedProgressRevision', remote);
    if (update.expectedProgressRevision !== undefined) params['expectedProgressRevision'] = update.expectedProgressRevision;
    if (update.locationRevision !== undefined) params['locationRevision'] = update.locationRevision;
    if (transactionId !== undefined) params['transactionId'] = transactionId;
    if (update.operationId !== undefined) {
      this.validateOperationId(update.operationId, remote, command);
      if (transactionId !== undefined) {
        this.fail(remote, 'invalidInput', 'operationId cannot be combined with transactionId', command);
      }
      params['operationId'] = update.operationId;
    }
    if (resolution !== undefined) this.attachLayout(params, resolution.anchor, resolution.layout, resolution.chapterTitle);
    return params;
  }

  private validateOperationId(operationId: string, remote: boolean, command: PositionCommand): void {
    if (typeof operationId !== 'string' || operationId.trim().length === 0 || operationId.length > 128) {
      this.fail(remote, 'invalidInput', 'operationId must be a non-blank token (1..=128 chars)', command);
    }
  }

  private async request(command: PositionCommand, params: JsonObject, remote: boolean,
    current?: () => boolean, dispatch?: BookRequestOptions): Promise<JsonObject> {
    const cancellation: BookRequestOptions = current === undefined ? {} : { shouldCancel: (): boolean => !current() };
    const write = command === 'reading.progress.update';
    let result: ReaderCoreResultEvent;
    if (!remote) {
      try {
        result = await this.runtime.request(command, params,
          write ? { ...cancellation, ...dispatch, canDispatch: dispatch?.canDispatch ?? current } : cancellation);
      } catch (error) {
        if (error instanceof BookRequestNotDispatchedError) throw error;
        throw classifyRemoteReadingCommandFailure(command, error);
      }
    } else {
      try {
        // A remote accepted progress write survives the caller's visibility lease and remains eligible for readback.
        if (write && (current?.() === false || dispatch?.canDispatch?.() === false))
          throw new BookRequestNotDispatchedError('reading progress owner retired before dispatch');
        if (!write && current?.() === false) throw new RemoteReadingGatewayError('cancelled', '书籍请求已取消', command);
        result = await this.runtime.request(command, params,
          write ? { ...dispatch, canContinue: current, canDispatch: dispatch?.canDispatch ?? current } : cancellation);
      } catch (error) {
        if (error instanceof BookRequestNotDispatchedError) throw error;
        throw classifyRemoteReadingCommandFailure(command, error);
      }
    }
    return result.data;
  }

  private attachLayout(params: JsonObject, anchor: LocalReadingAnchor, layout: LocalReadingLayout, title?: string): void {
    params['anchor'] = { chapterOffset: anchor.chapterOffset, chapterProgress: anchor.chapterProgress };
    params['layout'] = readingLocationLayoutParams(layout);
    if (title !== undefined && title.length > 0) params['chapterTitle'] = title;
  }

  private decodeProgress(input: unknown, identity: RemoteReadingIdentity, command: PositionCommand): LocalReadingProgress {
    const remote = identity.sourceId !== LOCAL_SOURCE_ID;
    const data = this.object(input, command + ' progress', remote);
    if (data['sourceId'] !== identity.sourceId || data['bookId'] !== identity.bookId)
      this.fail(remote, 'identityMismatch', command + ' returned a mismatched composite key', command);
    const bodyVersion = this.text(data, 'bodyVersion', command, remote, true);
    const processingVersion = this.text(data, 'processingVersion', command, remote, true);
    appendExpectedPositionVersions({}, bodyVersion, processingVersion);
    const locationRevision = this.text(data, 'locationRevision', command, remote, true);
    const progressRevision = this.text(data, 'progressRevision', command, remote, true);
    const operationId = this.text(data, 'operationId', command, remote, true);
    const rawReplayed = data['operationReplayed'];
    if (rawReplayed !== undefined && rawReplayed !== null && typeof rawReplayed !== 'boolean') {
      this.fail(remote, 'invalidResponse', command + ' returned invalid operationReplayed', command);
    }
    const operationReplayed = typeof rawReplayed === 'boolean' ? rawReplayed : undefined;
    return { bookId: identity.bookId, ...this.position(data, command, remote),
      updatedAt: this.number(data, 'updatedAt', command, remote, Number.MAX_SAFE_INTEGER, true),
      ...(bodyVersion === undefined ? {} : { bodyVersion, processingVersion }),
      ...(locationRevision === undefined ? {} : { locationRevision }),
      ...(progressRevision === undefined ? {} : { progressRevision }),
      ...(operationId === undefined ? {} : { operationId }),
      ...(operationReplayed === undefined ? {} : { operationReplayed }) };
  }

  private position(data: JsonObject, command: string, remote: boolean): ReadingPosition {
    return { chapterIndex: this.number(data, 'chapterIndex', command, remote, this.maximumChapter(remote), true),
      chapterOffset: this.number(data, 'chapterOffset', command, remote, Number.MAX_SAFE_INTEGER, true),
      chapterProgress: this.number(data, 'chapterProgress', command, remote, 1, false) };
  }

  private validatePosition(position: ReadingPosition, remote: boolean, prefix: string): void {
    if (!Number.isSafeInteger(position.chapterIndex) || position.chapterIndex < 0 || position.chapterIndex > this.maximumChapter(remote))
      this.fail(remote, 'invalidInput', prefix + 'chapterIndex must be a non-negative ' + (remote ? 'int32' : 'uint32'));
    if (!Number.isSafeInteger(position.chapterOffset) || position.chapterOffset < 0)
      this.fail(remote, 'invalidInput', prefix + 'chapterOffset must be a non-negative safe integer');
    if (!Number.isFinite(position.chapterProgress) || position.chapterProgress < 0 || position.chapterProgress > 1)
      this.fail(remote, 'invalidInput', prefix + 'chapterProgress must be between 0 and 1');
  }

  private validateLayout(layout: LocalReadingLayout, remote: boolean): void {
    const error = readingLocationLayoutError(layout);
    if (error !== undefined) this.fail(remote, 'invalidInput', error);
  }

  private maximumChapter(remote: boolean): number { return remote ? 0x7fffffff : 0xffffffff; }

  private object(value: unknown, context: string, remote: boolean): JsonObject {
    if (typeof value !== 'object' || value === null || Array.isArray(value))
      this.fail(remote, 'invalidResponse', context + ' returned a non-object value');
    return value as JsonObject;
  }

  private requiredText(data: JsonObject, field: string, context: string, remote: boolean): string {
    const value = this.text(data, field, context, remote, false) as string;
    if (remote && value.trim().length === 0) this.fail(remote, 'invalidResponse', context + ' returned blank ' + field);
    return value;
  }

  private text(data: JsonObject, field: string, context: string, remote: boolean, optional: boolean): string | undefined {
    const value = data[field];
    if (optional && (value === null || value === undefined)) return undefined;
    if (typeof value !== 'string') this.fail(remote, 'invalidResponse', context + ' returned invalid ' + field);
    return value;
  }

  private nonBlank(value: string | undefined, field: string, remote: boolean): void {
    if (value !== undefined && (typeof value !== 'string' || value.trim().length === 0))
      this.fail(remote, 'invalidInput', field + ' must be a non-blank string');
  }

  private number(data: JsonObject, field: string, context: string, remote: boolean, limit: number, integer: boolean): number {
    const value = data[field];
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > limit ||
      (integer && !Number.isSafeInteger(value))) this.fail(remote, 'invalidResponse', context + ' returned invalid ' + field);
    return value;
  }

  private fail(remote: boolean, code: RemoteReadingErrorCode, message: string, command?: PositionCommand): never {
    if (remote) throw new RemoteReadingGatewayError(code, message, command);
    throw new Error(message);
  }
}

interface ProgressWriteFailure {
  event?: ReaderCoreErrorEvent;
  nonExecution?: boolean;
}

function progressWriteFailureEnvelope(error: unknown): ProgressWriteFailure | undefined {
  const raw = error instanceof RemoteReadingGatewayError ? error.causeValue : error;
  return raw !== null && typeof raw === 'object' ? raw as ProgressWriteFailure : undefined;
}

export function readingProgressWriteFailure(error: unknown): ReaderCoreErrorEvent['error'] | undefined {
  return progressWriteFailureEnvelope(error)?.event?.error;
}

export function readingProgressWriteDidNotExecute(error: unknown): boolean {
  const envelope = progressWriteFailureEnvelope(error);
  const event = envelope?.event?.error;
  const details = event?.details;
  if (envelope?.nonExecution === true || details?.['nonExecution'] === true) return true;
  const kind = details?.['transactionKind'];
  const pending = details?.['pendingHostOperationCount'];
  const retryDelay = details?.['retryAfterMillis'];
  return event?.code === 'TRANSACTION_PENDING' &&
    (kind === 'storageApply' || kind === 'persistenceMutation' || kind === 'hostOperationDrain') &&
    typeof pending === 'number' && Number.isSafeInteger(pending) && pending >= 0 &&
    typeof retryDelay === 'number' && Number.isSafeInteger(retryDelay) && retryDelay >= 0;
}
