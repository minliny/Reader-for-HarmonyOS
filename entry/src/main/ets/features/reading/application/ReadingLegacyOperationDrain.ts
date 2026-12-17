import { hilog } from '@kit.PerformanceAnalysisKit';
import fileIo from '@ohos.file.fs';
import util from '@ohos.util';
import type { BusinessError } from '@ohos.base';
import type { JsonObject, ReaderCoreResultEvent } from '@reader/core-harmony';
import {
  matchesLibraryActivation,
  readLibraryActivationState,
  type LibraryActivationReadResult,
  type ReaderOperationRuntimePort,
  type ReaderRuntimeOwnerPort,
} from '../../../common/ReaderRuntimeOwnerPort';
import { isCurrentRuntimeOwner } from '../../../app/ReaderRuntimeIdentity';
import { quarantineCorruptSnapshotFile, replaceReaderAtomicSnapshot } from '../../../app/ReaderAtomicSnapshotFile';
import type { ReaderWriteEvidence } from '../../../app/ReaderWriteEvidence';
import { BookRequestNotDispatchedError, type BookRequestOptions } from '../../../common/BookRequestTypes';
import { AsyncSerialLane } from '../../../common/AsyncSerialLane';
import { imageClearActivationMatches, readingOperationDirectory, readRetainedImageClearReceipt, retainImageClearCommit, retireReadingImageClear, stageReadingImageClear, type ReadingImageClearAnchor } from './ReadingImageClearAnchor';
import { isReadingNoExecution, operationBinding, operationObject, readReadingMutationSequence, readingAdmissionConflict, readingReceiptPrefix, settleReadingReceipt, type ReadingMutationMethod, type ReadingOperationBinding, type ReadingQualifiedReceipt } from './ReadingMutationReceipt';

export interface ReadingOperationContext { sourceId: string; bookId: string; title?: string; author?: string; requestedCount?: number; confirmedBefore?: number; ownerAction?: 'createChapterStart' | 'createPosition' | 'delete' | 'clear' | 'retiredSourceCleanup' | 'settingsTextClear'; }
export interface ReadingOperationIntent {
  version: 1;
  method: ReadingMutationMethod;
  params: JsonObject;
  context: ReadingOperationContext;
  libraryId?: string;
  writerInstanceId?: string;
  phase: 'pending' | 'confirmed' | 'notDispatched';
  binding?: ReadingOperationBinding;
  result?: JsonObject;
}
export interface ReadingRecoveredOperation { intent: ReadingOperationIntent; data: JsonObject; imagesCompleted?: boolean; needsImageConfirmation?: boolean; }
export type ReadingReconciliationResult = { kind: 'confirmed'; recovered: ReadingRecoveredOperation } |
  { kind: 'notDispatched'; intent: ReadingOperationIntent } | { kind: 'unavailable' };
export class ReadingOperationPendingError extends Error {
  readonly intent?: ReadingOperationIntent;
  readonly blocked: boolean;
  readonly confirmed: boolean;
  constructor(message: string, intent?: ReadingOperationIntent, blocked: boolean = false, confirmed: boolean = false) {
    super(message); this.intent = intent; this.blocked = blocked; this.confirmed = confirmed;
  }
}
type CompleteReadingMutation = (current: () => boolean) => Promise<void>;
interface LiveReadingMutation {
  intent: ReadingOperationIntent;
  writing: boolean;
  complete?: CompleteReadingMutation;
  imageAnchor?: ReadingImageClearAnchor;
}

function scopedImageClear(intent: ReadingOperationIntent): boolean {
  return intent.method === 'cache.clear' && (intent.params['scope'] === 'book' || intent.params['scope'] === 'chapter');
}

function readingMutationScope(context: ReadingOperationContext): string {
  return JSON.stringify([context.sourceId, context.bookId]);
}

// The old offline and settings surfaces may enter migration concurrently.
const bookmarkDrain = new AsyncSerialLane();
const cacheClearDrain = new AsyncSerialLane();

/** Live commands and old records share Core receipt validation. The file lane only drains v1 records. */
class ReadingOperationReceipts {
  private readonly runtime: ReaderOperationRuntimePort;
  private readonly ownsRuntime: () => boolean;
  private readonly domain: 'bookmark' | 'cacheClear';
  private readonly lane: AsyncSerialLane;
  private readonly live = new Map<string, LiveReadingMutation>();
  constructor(runtime: ReaderOperationRuntimePort, domain: 'bookmark' | 'cacheClear', ownsRuntime?: () => boolean) {
    this.runtime = runtime; this.domain = domain;
    this.ownsRuntime = ownsRuntime ?? ((): boolean => isCurrentRuntimeOwner(runtime as ReaderRuntimeOwnerPort));
    this.lane = domain === 'bookmark' ? bookmarkDrain : cacheClearDrain;
  }
  retireLive(): void { this.live.clear(); }

  async pending(context?: ReadingOperationContext): Promise<ReadingOperationIntent | undefined> {
    const original = context === undefined ? undefined : this.live.get(readingMutationScope(context));
    return original?.intent ?? this.lane.enqueue(async (): Promise<ReadingOperationIntent | undefined> => this.load());
  }

  async execute<T>(method: ReadingMutationMethod, params: JsonObject, context: ReadingOperationContext,
    qualify: (data: JsonObject) => T, current: () => boolean, evidence?: ReaderWriteEvidence,
    complete?: CompleteReadingMutation, manga?: boolean, files?: string[]): Promise<T> {
    const scope = readingMutationScope(context);
    const initial = this.live.get(scope);
    const libraryCurrent = this.runtime.currentLibraryActivationChecker?.();
    const active = (): boolean => this.runtimeCurrent() && current() && libraryCurrent?.() !== false;
    if (!active()) throw new Error('操作已取消');
    if (initial !== undefined) {
      const original = initial.intent;
      const oldParams = { ...original.params };
      delete oldParams['operationId'];
      delete oldParams['sequence'];
      if (method !== original.method || JSON.stringify(params) !== JSON.stringify(oldParams))
        throw new ReadingOperationPendingError('本书仍有待核对的操作', original, false, original.phase === 'confirmed');
      const data = await this.recoverLive(initial, original.context, qualify, active, true, evidence);
      return qualify(data);
    }
    const activation = await readLibraryActivationState(this.runtime);
    if (this.runtime.readLibraryBackupIdentity !== undefined && activation.status !== 'ok')
      throw new Error('图书馆状态校验尚未完成，请稍后重试');
    const libraryId = activation.identity?.libraryId;
    const writerInstanceId = activation.identity?.writerInstanceId;
    for (let attempt = 0; attempt < 4 && active(); attempt += 1) {
      const preserve = this.domain === 'cacheClear' ? (binding: ReadingOperationBinding): Promise<void> =>
        this.retainImageCommit(binding, activation, active) : undefined;
      const sequence = await readReadingMutationSequence(this.runtime, method, active, preserve) + 1;
      if (!Number.isSafeInteger(sequence) || sequence < 1) throw new Error('操作流水号已达到上限');
      if (!active()) break;
      if (this.live.has(scope)) throw new Error('本书操作仍在处理');
      const intent: ReadingOperationIntent = { version: 1, method, context: { ...context }, phase: 'pending', libraryId, writerInstanceId,
        params: { ...params, operationId: `${util.generateRandomUUID()}/${sequence}`, sequence } };
      const imageAnchor: ReadingImageClearAnchor | undefined = manga === undefined || libraryId === undefined ||
        writerInstanceId === undefined || files === undefined || files.length === 0 ? undefined : {
          operationId: intent.params['operationId'] as string, sequence, libraryId, writerInstanceId, files,
          sourceId: context.sourceId, bookId: context.bookId, chapterIndex: params['chapterIndex'] as number | undefined, manga,
          expectedCatalogVersion: typeof params['expectedCatalogVersion'] === 'string' ? params['expectedCatalogVersion'] : undefined,
          expectedChapterId: typeof params['expectedChapterId'] === 'string' ? params['expectedChapterId'] : undefined,
        };
      const live: LiveReadingMutation = { intent, writing: true, complete, imageAnchor };
      this.live.set(scope, live);
      let dispatched = false;
      try {
        if (imageAnchor !== undefined) await stageReadingImageClear(this.runtime, imageAnchor);
        if (!active()) throw new Error('操作已取消');
        const result = await this.runtime.request(method, intent.params, {
          canDispatch: active, onDispatch: (): void => { dispatched = true; evidence?.dispatched(); },
        });
        if (!dispatched) evidence?.dispatched();
        dispatched = true;
        qualify(result.data);
        intent.phase = 'confirmed';
        evidence?.confirmed();
      } catch (error) {
        if (!dispatched || error instanceof BookRequestNotDispatchedError || isReadingNoExecution(error, this.domain)) {
          if (dispatched) evidence?.rejectedBeforeExecution();
          if (this.live.get(scope) === live) this.live.delete(scope);
          if (imageAnchor !== undefined) await retireReadingImageClear(this.runtime, imageAnchor).catch((): void => {});
          if (readingAdmissionConflict(error, this.domain)) continue;
          throw error as Error;
        }
      } finally { live.writing = false; }
      const data = await this.recoverLive(live, context, qualify, active, false, evidence);
      return qualify(data);
    }
    throw new Error('操作暂无法开始，请重试');
  }

  private async retainImageCommit(binding: ReadingOperationBinding, activation: LibraryActivationReadResult,
    current: () => boolean): Promise<void> {
    if (await retainImageClearCommit(this.runtime, binding, activation, current)) return;
    const intent = await this.load(true);
    if (intent === undefined || !scopedImageClear(intent) || intent.params['operationId'] !== binding.operationId ||
      intent.phase === 'notDispatched' || !imageClearActivationMatches(intent, activation)) return;
    if (intent.binding?.payloadFingerprint === binding.payloadFingerprint) return;
    const receipt = await this.queryKnownIntent(intent);
    if (receipt?.binding.payloadFingerprint !== binding.payloadFingerprint)
      throw new ReadingOperationPendingError('旧图片清理回执暂无法核实', intent, true);
    await this.lane.enqueue(async (): Promise<void> => {
      const disk = await this.load(true);
      if (disk === undefined || !this.same(disk, intent) || !current()) return;
      await replaceReaderAtomicSnapshot(this.path(), readingOperationDirectory(this.runtime), JSON.stringify({
        ...intent, phase: 'confirmed', binding: receipt.binding, result: receipt.data,
      }));
    });
  }

  private async recoverLive<T>(live: LiveReadingMutation, context: ReadingOperationContext,
    qualify: (data: JsonObject) => T, current: () => boolean, continuing: boolean,
    evidence?: ReaderWriteEvidence): Promise<JsonObject> {
    const intent = live.intent;
    this.assertContext(intent, context);
    const scope = readingMutationScope(context);
    const active = (): boolean => this.runtimeCurrent() && this.live.get(scope) === live && current();
    if (!active() || live.writing)
      throw new ReadingOperationPendingError('原操作暂不可核对', intent, false, intent.phase === 'confirmed');
    live.writing = true;
    try {
      let receipt = await this.queryKnownIntent(intent, live.imageAnchor);
      if (receipt === undefined && continuing) {
        let dispatched = false;
        let result: ReaderCoreResultEvent;
        try {
          const options: BookRequestOptions = { canDispatch: active };
          if (evidence !== undefined) {
            options.onDispatch = (): void => { dispatched = true; evidence?.dispatched(); };
          }
          result = await this.runtime.request(intent.method, intent.params, options);
        } catch (error) {
          if (error instanceof BookRequestNotDispatchedError && dispatched) evidence?.rejectedBeforeExecution();
          throw error;
        }
        if (!dispatched) evidence?.dispatched();
        qualify(result.data);
        this.confirmLive(live, evidence);
        receipt = await this.queryKnownIntent(intent, live.imageAnchor);
      }
      if (receipt === undefined) throw new Error('原操作结果尚未确认，请核对或继续原操作');
      qualify(receipt.data);
      if (live.imageAnchor !== undefined) {
        intent.binding = receipt.binding;
        intent.result = receipt.data;
      }
      this.confirmLive(live, evidence);
      if (!active()) throw new Error('当前页面已切换，可稍后核对原操作');
      if (live.complete !== undefined) {
        if (intent.writerInstanceId !== undefined &&
          matchesLibraryActivation(intent, await readLibraryActivationState(this.runtime)) !== 'match')
          throw new ReadingOperationPendingError('原操作所属书库已切换，无法继续清理图片', intent, true, true);
        await live.complete(active);
        live.complete = undefined;
      }
      if (live.imageAnchor !== undefined) {
        await retireReadingImageClear(this.runtime, live.imageAnchor);
        live.imageAnchor = undefined;
      }
      await this.settleKnown(intent, receipt.binding, receipt.phase, receipt.data, active);
      if (this.live.get(scope) === live) this.live.delete(scope);
      return receipt.data;
    } catch (error) {
      const issue = error as ReadingOperationPendingError;
      const reported = issue.intent;
      if (reported !== undefined) {
        if (reported.binding !== undefined) intent.binding = reported.binding;
        if (reported.result !== undefined) intent.result = reported.result;
      }
      throw new ReadingOperationPendingError(issue.message, intent, issue.blocked === true,
        intent.phase === 'confirmed' || issue.confirmed === true);
    } finally { live.writing = false; }
  }

  private confirmLive(live: LiveReadingMutation, evidence?: ReaderWriteEvidence): void {
    live.intent.phase = 'confirmed';
    if (evidence === undefined) return;
    if (evidence.dispatchedCount > 0 && evidence.confirmedCount >= evidence.dispatchedCount) return;
    if (evidence.dispatchedCount === evidence.confirmedCount) evidence.dispatched();
    evidence.confirmed();
  }

  /** Exact pure read first. Null/head observations never submit a write or
   * clear the intent. Only a qualified receipt may reach metadata settlement. */
  async reconcile<T>(context: ReadingOperationContext, qualify: (data: JsonObject, intent: ReadingOperationIntent) => T,
    current: () => boolean, expected?: ReadingOperationIntent): Promise<ReadingRecoveredOperation | undefined> {
    const result = await this.reconcileResult(context, qualify, current, expected);
    return result.kind === 'confirmed' ? result.recovered : undefined;
  }

  /** Explicit user escape to discard a known blocked/orphan intent that can
   * no longer be reconciled or continued. Never runs silently during writes. */
  async discardBlocked(expected: ReadingOperationIntent): Promise<boolean> {
    const scope = readingMutationScope(expected.context);
    const live = this.live.get(scope);
    if (live !== undefined && this.same(live.intent, expected)) {
      if (live.writing) return false;
      return this.live.delete(scope);
    }
    return this.lane.enqueue(async (): Promise<boolean> => {
      this.assertCurrent();
      const intent = await this.load();
      if (intent === undefined) return false;
      if (!this.same(intent, expected)) {
        throw new ReadingOperationPendingError('原操作身份已变化，不能清除', intent, true);
      }
      await this.clear(intent);
      hilog.warn(0x5244, 'Reader', 'Discarded blocked reading intent on explicit user request: domain=%{public}s', this.domain);
      return true;
    });
  }
  async continueOriginal<T>(context: ReadingOperationContext, qualify: (data: JsonObject, intent: ReadingOperationIntent) => T,
    evidence: ReaderWriteEvidence | undefined, current: () => boolean,
    finishImages?: (intent: ReadingOperationIntent) => Promise<void>): Promise<ReadingRecoveredOperation | undefined> {
    const result = await this.reconcileResult(context, qualify, current, undefined, true, evidence, finishImages);
    return result.kind === 'confirmed' ? result.recovered : undefined;
  }

  async reconcileResult<T>(context: ReadingOperationContext | undefined,
    qualify: ((data: JsonObject, intent: ReadingOperationIntent) => T) | undefined,
    current: () => boolean, expected?: ReadingOperationIntent, continuing: boolean = false, evidence?: ReaderWriteEvidence,
    finishImages?: (intent: ReadingOperationIntent) => Promise<void>): Promise<ReadingReconciliationResult> {
    const live = expected === undefined && context !== undefined ? this.live.get(readingMutationScope(context)) : undefined;
    if (live !== undefined && context !== undefined) {
      const data = await this.recoverLive(live, context, value => qualify?.(value, live.intent), current, continuing, evidence);
      return { kind: 'confirmed', recovered: { intent: live.intent, data, imagesCompleted: this.domain === 'cacheClear' } };
    }
    return this.lane.enqueue(async (): Promise<ReadingReconciliationResult> => {
      if (context !== undefined) this.assertCurrent();
      if (!current()) return { kind: 'unavailable' };
      const intent = await this.load();
      if (context === undefined && !current()) return { kind: 'unavailable' };
      if (expected !== undefined && (intent === undefined || !this.same(intent, expected)))
        throw new ReadingOperationPendingError('原操作身份已变化，请刷新原记录', intent, true);
      if (intent === undefined) return { kind: 'unavailable' };
      if (context !== undefined) this.assertContext(intent, context);
      if (intent.phase === 'notDispatched') {
        await this.clear(intent);
        return { kind: 'notDispatched', intent };
      }
      if (context === undefined && scopedImageClear(intent)) return { kind: 'unavailable' };
      let receipt = await this.queryKnownIntent(intent);
      if (receipt === undefined && continuing && current() && qualify !== undefined)
        receipt = await this.replayLegacy(intent, qualify, current, evidence);
      if (context === undefined && (receipt === undefined || !current())) return { kind: 'unavailable' };
      if (receipt === undefined) throw new ReadingOperationPendingError('原操作结果尚未确认；可核对，或明确继续同一原操作', intent);
      qualify?.(receipt.data, intent);
      const recovered: ReadingRecoveredOperation = { intent, data: receipt.data };
      if (scopedImageClear(intent)) {
        if (!continuing) return { kind: 'confirmed', recovered: { ...recovered, needsImageConfirmation: true } };
        if (finishImages === undefined) throw new ReadingOperationPendingError('请在原书确认图片清理', intent, false, true);
        try { await finishImages(intent); } catch (error) {
          throw new ReadingOperationPendingError((error as Error).message, intent, false, true);
        }
        recovered.imagesCompleted = true;
      }
      await this.finishQualified(intent, receipt.binding, receipt.phase, receipt.data);
      if (evidence?.dispatchedCount === 0) { evidence.dispatched(); evidence.confirmed(); }
      return { kind: 'confirmed', recovered };
    });
  }

  private async replayLegacy<T>(intent: ReadingOperationIntent, qualify: (data: JsonObject, intent: ReadingOperationIntent) => T,
    current: () => boolean, evidence?: ReaderWriteEvidence): Promise<ReadingQualifiedReceipt> {
    let confirmed = false;
    let dispatched = false;
    try {
      const { data } = await this.runtime.request(intent.method, intent.params, {
        canDispatch: (): boolean => this.runtimeCurrent() && current(),
        onDispatch: (): void => { dispatched = true; evidence?.dispatched(); },
      });
      if (!dispatched) evidence?.dispatched();
      dispatched = true;
      qualify(data, intent);
      confirmed = true;
      if (evidence?.dispatchedCount === 0) evidence.dispatched();
      evidence?.confirmed();
      const receipt = await this.queryKnownIntent(intent);
      if (receipt === undefined) throw new Error('操作已确认，详细记录暂不可读');
      return receipt;
    } catch (error) {
      const notDispatched = error instanceof BookRequestNotDispatchedError;
      const blocked = (error as ReadingOperationPendingError).blocked === true || isReadingNoExecution(error, this.domain);
      if (!confirmed && (blocked || (notDispatched && dispatched))) evidence?.rejectedBeforeExecution();
      throw new ReadingOperationPendingError((error as Error).message, intent, blocked, confirmed);
    }
  }

  private async queryIntent(intent: ReadingOperationIntent, imageAnchor?: ReadingImageClearAnchor): Promise<ReadingQualifiedReceipt | undefined> {
    this.assertCurrent();
    const expected: JsonObject = this.domain === 'bookmark' ? { action: intent.method === 'bookmark.create' ? 'create' : 'delete', params: intent.params } : intent.params;
    let data: JsonObject;
    try { data = (await this.runtime.request(`${readingReceiptPrefix(intent.method)}.query`, { operationId: intent.params['operationId'], expected }, { canDispatch: (): boolean => this.runtimeCurrent() })).data; }
    catch (error) { throw new ReadingOperationPendingError(`原操作核对不可用：${(error as Error).message}`, intent, true); }
    const head = data['head'] === null ? undefined : operationBinding(data['head']);
    if (data['receipt'] === null) {
      const activationMatch = this.runtime.readLibraryBackupIdentity === undefined ? undefined :
        matchesLibraryActivation(intent, await readLibraryActivationState(this.runtime));
      if (activationMatch === 'unverified') {
        throw new ReadingOperationPendingError('图书馆状态校验尚未完成，原操作记录已保留；请稍后核对', intent, true, intent.phase === 'confirmed');
      }
      const switched = activationMatch === 'mismatch' ||
        (activationMatch === undefined && (intent.libraryId !== undefined || intent.writerInstanceId !== undefined));
      if (scopedImageClear(intent) && activationMatch === 'match' && head !== undefined && head.sequence > (intent.params['sequence'] as number)) {
        if (intent.binding !== undefined && intent.result !== undefined)
          return { binding: intent.binding, phase: 'settled', data: intent.result };
        const retained = imageAnchor === undefined ? undefined : await readRetainedImageClearReceipt(this.runtime, imageAnchor);
        if (retained !== undefined && (intent.binding === undefined || intent.binding.payloadFingerprint === retained.binding.payloadFingerprint))
          return retained;
      }
      if (intent.phase === 'confirmed') {
        throw new ReadingOperationPendingError(
          switched
            ? '原操作曾在另一书库确认，当前书库找不到原回执，无法确认当前状态，请检查目标列表后清除记录'
            : '已确认操作的记录缺失，无法确认当前状态，请核对目标列表后清除记录',
          intent, true, true);
      }
      if (switched) {
        throw new ReadingOperationPendingError(
          '原操作属于另一书库或恢复前的实例，当前书库找不到原回执，无法确认当前状态，请核对列表后清除记录',
          intent, true, false);
      }
      if (head !== undefined && head.sequence >= (intent.params['sequence'] as number))
        throw new ReadingOperationPendingError('上次操作记录缺失且已有新操作，请核对列表', intent, true);
      if (intent.params['sequence'] !== (head?.sequence ?? 0) + 1)
        throw new ReadingOperationPendingError('操作序号与当前记录不连续，已暂停后续操作', intent, true);
      return undefined;
    }
    const receipt = operationObject(data['receipt']); const binding = operationBinding(receipt['binding']);
    if (head === undefined || head.sequence < binding.sequence || (head.sequence === binding.sequence &&
      (head.operationId !== binding.operationId || head.payloadFingerprint !== binding.payloadFingerprint)))
      throw new ReadingOperationPendingError('状态记录与操作结果不符', intent, true);
    if (binding.operationId !== intent.params['operationId'] || binding.sequence !== intent.params['sequence'] ||
      (intent.binding !== undefined && (binding.payloadFingerprint !== intent.binding.payloadFingerprint || binding.operationId !== intent.binding.operationId)))
      throw new ReadingOperationPendingError('操作结果与原请求不符，已暂停后续操作', intent, true);
    const phase = receipt['phase'];
    if (phase !== 'committed' && phase !== 'settled') throw new ReadingOperationPendingError('操作状态无效', intent, true);
    let result: JsonObject;
    if (this.domain === 'bookmark') {
      const outcome = operationObject(receipt['outcome']);
      if (outcome['action'] !== (intent.method === 'bookmark.create' ? 'create' : 'delete')) throw new ReadingOperationPendingError('操作结果类型不符', intent, true);
      result = operationObject(outcome['result']);
    } else result = operationObject(receipt['result']);
    return { binding, phase, data: result };
  }
  private async queryKnownIntent(intent: ReadingOperationIntent, imageAnchor?: ReadingImageClearAnchor): Promise<ReadingQualifiedReceipt | undefined> {
    try { return await this.queryIntent(intent, imageAnchor); }
    catch (error) { const issue = error as ReadingOperationPendingError;
      throw new ReadingOperationPendingError(issue.message, intent, issue.blocked === true, intent.phase === 'confirmed' || issue.confirmed === true); }
  }
  private async finishQualified(intent: ReadingOperationIntent, binding: ReadingOperationBinding,
    phase: 'committed' | 'settled', data: JsonObject): Promise<void> {
    try {
      await this.settleKnown(intent, binding, phase, data);
      await this.clear(intent);
    } catch (error) { const issue = error as ReadingOperationPendingError;
      throw new ReadingOperationPendingError(issue.message, { ...intent, phase: 'confirmed', binding, result: data }, issue.blocked === true, true); }
  }
  private async settleKnown(intent: ReadingOperationIntent, binding: ReadingOperationBinding,
    phase: 'committed' | 'settled', data: JsonObject, current?: () => boolean): Promise<void> {
    this.assertCurrent();
    if (phase === 'settled') return;
    try {
      await settleReadingReceipt(this.runtime, readingReceiptPrefix(intent.method), binding,
        (): boolean => this.runtimeCurrent() && current?.() !== false);
    } catch (_) {
      // A lost metadata ACK is resolved by reading the same exact ID.
      const confirmed: ReadingOperationIntent = { ...intent, phase: 'confirmed', binding, result: data };
      if ((await this.queryIntent(confirmed))?.phase !== 'settled')
        throw new ReadingOperationPendingError('操作已确认，记录收尾尚未完成', confirmed, false, true);
    }
  }
  private async load(probe: boolean = false): Promise<ReadingOperationIntent | undefined> {
    this.assertCurrent(); let raw: string;
    try { raw = await fileIo.readText(this.path()); }
    catch (error) { if ((error as BusinessError).code === 13900002) raw = ''; else throw new ReadingOperationPendingError('旧操作记录暂不可读'); }
    this.assertCurrent();
    if (raw === '') return undefined;
    let disk: ReadingOperationIntent;
    let reason = 'malformed_json_or_result';
    try {
      disk = JSON.parse(raw) as ReadingOperationIntent;
      if (disk?.version !== 1 || (this.domain === 'bookmark' ? disk.method !== 'bookmark.create' && disk.method !== 'bookmark.delete' : disk.method !== 'cache.clear') ||
        !this.validNewId(disk.params?.['operationId'], disk.params?.['sequence']) || !this.validContext(disk.context) ||
        (disk.libraryId !== undefined && (typeof disk.libraryId !== 'string' || disk.libraryId.trim().length === 0)) ||
        (disk.writerInstanceId !== undefined && (typeof disk.writerInstanceId !== 'string' || disk.writerInstanceId.trim().length === 0)) ||
        (disk.context.requestedCount !== undefined && (!Number.isSafeInteger(disk.context.requestedCount) || disk.context.requestedCount < 1)) ||
        (disk.context.confirmedBefore !== undefined && (!Number.isSafeInteger(disk.context.confirmedBefore) || disk.context.confirmedBefore < 0 || disk.context.requestedCount === undefined || disk.context.confirmedBefore >= disk.context.requestedCount)) ||
        (disk.phase !== 'pending' && disk.phase !== 'confirmed' && disk.phase !== 'notDispatched')) {
        reason = 'invalid_schema';
        throw new Error(reason);
      }
      if (disk.phase === 'confirmed') {
        const binding = operationBinding(disk.binding);
        if (binding.operationId !== disk.params['operationId'] || binding.sequence !== disk.params['sequence']) {
          reason = 'confirmed_identity_mismatch';
          throw new Error(reason);
        }
        operationObject(disk.result);
      } else if (disk.binding !== undefined || disk.result !== undefined) {
        reason = 'unexpected_result_on_pending';
        throw new Error(reason);
      }
    } catch (_) {
      if (probe) return undefined;
      await this.quarantineCorrupt(reason);
      throw new ReadingOperationPendingError('原操作记录已损坏并隔离，请核对后再试', undefined, true);
    }
    if (!probe && disk.phase !== 'confirmed' && this.runtime.readLibraryBackupIdentity !== undefined &&
      (disk.libraryId !== undefined || disk.writerInstanceId !== undefined) &&
      matchesLibraryActivation(disk, await readLibraryActivationState(this.runtime)) === 'mismatch') {
      await this.quarantineCorrupt('library_activation_mismatch');
      return undefined;
    }
    return disk;
  }

  private async quarantineCorrupt(reason: string): Promise<void> {
    this.assertCurrent();
    hilog.warn(0x5244, 'Reader', 'Quarantining invalid reading operation intent domain=%{public}s reason=%{public}s',
      this.domain, reason);
    await quarantineCorruptSnapshotFile(this.path(), readingOperationDirectory(this.runtime), '');
  }
  private async clear(intent: ReadingOperationIntent): Promise<void> {
    const disk = await this.load();
    if (disk === undefined) return;
    if (!this.same(disk, intent)) throw new ReadingOperationPendingError('旧状态不能清除当前操作', intent, true);
    this.assertCurrent();
    await replaceReaderAtomicSnapshot(this.path(), readingOperationDirectory(this.runtime), '');
  }
  private path(): string {
    const file = this.domain === 'bookmark' ? 'reader-bookmark-intent-v1.json' : 'reader-cache-clear-intent-v1.json';
    return `${readingOperationDirectory(this.runtime)}/${file}`;
  }
  private runtimeCurrent(): boolean { try { return this.ownsRuntime(); } catch (_) { return false; } }
  private assertCurrent(): void { if (!this.runtimeCurrent()) throw new ReadingOperationPendingError('页面会话已切换，请稍后重试'); }
  private same(a: ReadingOperationIntent, b: ReadingOperationIntent): boolean { return a.method === b.method && a.libraryId === b.libraryId && a.writerInstanceId === b.writerInstanceId && JSON.stringify(a.params) === JSON.stringify(b.params) && JSON.stringify(a.context) === JSON.stringify(b.context); }
  private validContext(context: ReadingOperationContext | undefined): boolean {
    return typeof context?.sourceId === 'string' && typeof context?.bookId === 'string' &&
      (context.title === undefined || typeof context.title === 'string') &&
      (context.author === undefined || typeof context.author === 'string');
  }
  private assertContext(intent: ReadingOperationIntent, context: ReadingOperationContext): void { if (intent.context.sourceId !== context.sourceId || intent.context.bookId !== context.bookId || intent.context.title !== context.title || intent.context.author !== context.author) throw new ReadingOperationPendingError('另一项待处理操作尚未完成，请返回原页面核对', intent, true); }
  private validNewId(id: unknown, sequence: unknown): boolean {
    return typeof sequence === 'number' && Number.isSafeInteger(sequence) && sequence > 0 && typeof id === 'string' &&
      new RegExp('^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/' + String(sequence) + '$').test(id);
  }

}

export class BookmarkOperationIntentStore extends ReadingOperationReceipts {
  constructor(runtime: ReaderOperationRuntimePort, ownsRuntime?: () => boolean) { super(runtime, 'bookmark', ownsRuntime); }
}
export class CacheClearOperationIntentStore extends ReadingOperationReceipts {
  constructor(runtime: ReaderOperationRuntimePort, ownsRuntime?: () => boolean) { super(runtime, 'cacheClear', ownsRuntime); }
}

export async function drainLegacyReadingOperations(runtime: ReaderOperationRuntimePort, current: () => boolean): Promise<void> {
  const results = await Promise.allSettled([
    new BookmarkOperationIntentStore(runtime, current).reconcileResult(undefined, undefined, current),
    new CacheClearOperationIntentStore(runtime, current).reconcileResult(undefined, undefined, current),
  ]);
  for (const result of results) {
    if (result.status === 'rejected') throw result.reason as Error;
  }
}
