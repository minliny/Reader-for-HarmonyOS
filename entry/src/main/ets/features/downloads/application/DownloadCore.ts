import { readerForegroundWork } from '../../../common/ReaderForegroundWork';
import { bookshelfSourceNameNeedsLookup, readableBookshelfSourceName } from '../../../common/BookshelfSourceNameProjection';
import type { JsonObject, ReaderCoreResultEvent } from '@reader/core-harmony';
import { BookRequestNotDispatchedError, type BookRequestOptions } from '../../../common/BookRequestTypes';
import type { ShelfBook } from '../../../app/ReaderCoreGatewayTypes';
import util from '@ohos.util';
import { registerLibraryActivationCacheReset } from '../../../common/ReaderLibraryActivationRegistry';
import { MangaSessionGateway as MangaSessionClient } from '../../manga/application/MangaSession';
import { readingImageResourcesOf, type ReadingDownloadRuntimePort, type ReadingImageResourcesPort } from '../../../common/reading/ReadingFlowTypes';
import { loadLocalReadingToc } from '../../../common/reading/LocalReadingToc';
import { readCacheBookStatus, type CacheBookStatus } from '../../../common/reading/RemoteReadingContract';
import type { LocalReadingDownloadState } from '../../../common/reading/LocalReadingFlowTypes';

type ReceiptAction = 'prefetch' | 'pause' | 'resume' | 'cancel' | 'report';
export type DownloadControl = 'pause' | 'resume' | 'cancel';
export interface PrefetchRecoveryOptions {
  background?: boolean;
  replayPending?: boolean;
  settlingWithdrawal?: boolean;
  onInvalidated?: (start: number, end: number) => Promise<void>;
  onReceiptResolved?: () => void;
}
export interface DownloadIdentity { sourceId: string; bookId: string; }
export interface DownloadChapterIdentity extends DownloadIdentity { chapterIndex: number; }
export function downloadChapterKey(chapter: DownloadChapterIdentity): string {
  return `${chapter.sourceId}\0${chapter.bookId}\0${chapter.chapterIndex}`;
}
interface OperationScope extends DownloadIdentity { action: ReceiptAction; chapterIndex?: number; }
interface ReceiptBinding { operationId: string; sequence: number; payloadFingerprint: string; }
interface Receipt {
  binding: ReceiptBinding;
  action: ReceiptAction;
  phase: 'pending' | 'committed' | 'settled';
  data?: JsonObject;
}
interface ReceiptRead { head?: ReceiptBinding; receipt?: Receipt; canResumeOriginal: boolean; }
type DownloadRequest = (method: string, params: JsonObject, options?: BookRequestOptions) => Promise<ReaderCoreResultEvent>;
interface ReceiptLane {
  tail: Promise<void>;
  foregroundTail?: Promise<void>;
  promoteQueued?: () => void;
}
interface Original {
  method: string;
  scope: OperationScope;
  params: JsonObject;
  operationId: string;
  sequence: number;
}

// The operation ID records the original wire shape for cold receipt recovery.
const SINGLE_PREFETCH_TAG = '7d1a';
const RANGE_PREFETCH_TAG = '7d1b';
const PREFETCH_OWNER_HANDOFF_MS = 5000;
const PREFETCH_OWNER_POLL_MS = 100;

export class DownloadReceiptPending extends Error {
  constructor() { super('上次下载尚未取得 Core 完成回执'); }
}

export class DownloadSourceDisabled extends DownloadReceiptPending {}

export function downloadKey(sourceId: string, bookId: string): string {
  return JSON.stringify([sourceId, bookId]);
}

// A task or reader seed for a former shelf instance may preserve the title
// and withdrawal identity, but cannot re-admit that instance for reading.
export function downloadBookWithoutShelfEntry(book: ShelfBook): ShelfBook {
  return book.addedAt === 0 || book.sourceId === 'local'
    ? book
    : { ...book, contentKind: undefined, sourceName: undefined };
}

function resolveReadableSourceName(sourceId: string, raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return readableBookshelfSourceName(sourceId, trimmed) ? trimmed : undefined;
}

function record(value: unknown): JsonObject | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
  return value as JsonObject;
}

// Core's summary carries the raw bookSourceType. A missing type on a real
// source is legacy text. A missing source provides no authority at all.
function unlistedMedia(book: ShelfBook, source?: JsonObject): ShelfBook {
  let contentKind: 'text' | 'manga' | 'audio' | undefined;
  let sourceName: string | undefined;
  if (source !== undefined && typeof source['sourceVersion'] === 'string' && source['sourceVersion'].length > 0) {
    let type = source['bookSourceType'] ?? 0;
    if (typeof type === 'string') {
      // Source::content_kind uses Rust str::trim (Unicode White_Space), including NEL and excluding BOM.
      const code = /^\p{White_Space}*(?:([+-]?[0-9]+)\p{White_Space}*)?$/u.exec(type);
      if (code !== null) type = Number(code[1] ?? 0);
    }
    if (type === 0 && (book.contentKind === undefined || book.contentKind === 'text')) contentKind = 'text';
    if (type === 1 && book.contentKind !== 'manga') contentKind = 'audio';
    // A manga source alone cannot admit a new manga book. A previously
    // admitted book still needs the matching manifest and disk proof below.
    if (type === 2 && book.contentKind === 'manga') contentKind = 'manga';
    sourceName = resolveReadableSourceName(book.sourceId, source['name']);
  }
  return { ...book, contentKind, sourceName };
}

function binding(value: unknown): ReceiptBinding | undefined {
  if (value === undefined || value === null) return undefined;
  const row = record(value);
  const operationId = row?.['operationId'];
  const sequence = row?.['sequence'];
  const payloadFingerprint = row?.['payloadFingerprint'];
  if (typeof operationId !== 'string' || operationId.length === 0 || typeof sequence !== 'number' ||
    !Number.isSafeInteger(sequence) || sequence < 1 || typeof payloadFingerprint !== 'string' || payloadFingerprint.length === 0) {
    throw new Error('下载回执身份无效');
  }
  return { operationId, sequence, payloadFingerprint };
}

export class DownloadCore {
  private readonly runtime: ReadingDownloadRuntimePort;
  private readonly unregisterActivationReset: () => void;
  private readonly images: ReadingImageResourcesPort;
  private readonly inFlight: Map<string, Original> = new Map();
  private readonly lanes: Map<string, ReceiptLane> = new Map();
  private readonly completedPrefetch: Map<string, Receipt> = new Map();
  private readonly materialized: Map<string, Set<string>> = new Map();

  constructor(runtime: ReadingDownloadRuntimePort) {
    this.runtime = runtime;
    this.images = readingImageResourcesOf(runtime);
    this.unregisterActivationReset = registerLibraryActivationCacheReset((): void => {
      this.resetLibraryCache();
    }, runtime);
  }

  dispose(): void { this.unregisterActivationReset(); }

  private resetLibraryCache(): void {
    this.inFlight.clear();
    this.completedPrefetch.clear();
    this.materialized.clear();
  }

  status(book: DownloadIdentity, current: () => boolean, background: boolean = true): Promise<CacheBookStatus> {
    const options: BookRequestOptions = { shouldCancel: (): boolean => !current() };
    const request = background ? this.request : this.requestDirect;
    return readCacheBookStatus((method, params) => request(method, params, options), book);
  }

  prioritizeRange(book: DownloadIdentity, range: [number, number]): void {
    this.promoteLane({ sourceId: book.sourceId, bookId: book.bookId, action: 'prefetch' });
    for (let index = range[0]; index < range[1]; index += 1) {
      this.promoteLane({ sourceId: book.sourceId, bookId: book.bookId, action: 'report', chapterIndex: index });
    }
  }

  private promoteLane(scope: OperationScope): void {
    const lane = this.lanes.get(this.receiptKey(scope));
    if (lane !== undefined) {
      lane.foregroundTail = lane.tail;
      lane.promoteQueued?.();
    }
  }

  /** The current production Core supports exact text receipts. Manga uses
   * the existing manifest + opaque lease protocol, including Host disk proof. */
  async requestExact(method: string, params: JsonObject, options?: BookRequestOptions,
    background: boolean = true): Promise<ReaderCoreResultEvent> {
    const action: ReceiptAction = method === 'cache.book.prefetch' ? 'prefetch' :
      method === 'cache.chapter.materialization.report' ? 'report' :
        method === 'cache.download.pause' ? 'pause' : method === 'cache.download.resume' ? 'resume' : 'cancel';
    const foreground = readerForegroundWork(this.runtime);
    if (params['contentKind'] === 'manga' || params['manga'] !== undefined) {
      if (action !== 'prefetch') return this.runtime.request(method, params, options);
      let accepted = false;
      return this.runtime.request(method, params, { ...options,
        canDispatch: (): boolean => (accepted || foreground.isForeground()) && options?.canDispatch?.() !== false &&
          options?.shouldCancel?.() !== true,
        onCoreAccepted: (id: number): void => { accepted = true; options?.onCoreAccepted?.(id); },
      });
    }
    const sourceId = params['sourceId'], bookId = params['bookId'], chapterIndex = params['chapterIndex'];
    if (typeof sourceId !== 'string' || typeof bookId !== 'string' ||
      (action !== 'prefetch' && typeof chapterIndex !== 'number')) throw new Error('下载操作缺少书籍或章节身份');
    const scope: OperationScope = { sourceId, bookId, action,
      chapterIndex: typeof chapterIndex === 'number' ? chapterIndex : undefined };
    const key = this.receiptKey(scope);
    const lane: ReceiptLane = this.lanes.get(key) ?? { tail: Promise.resolve() };
    const request: DownloadRequest = (method, params, options) => lane.foregroundTail !== undefined ?
      this.requestDirect(method, params, options) : this.request(method, params, { ...options,
        canDispatch: (): boolean => options?.canDispatch?.() !== false &&
          (method !== 'cache.book.prefetch' || foreground.isForeground() || lane.foregroundTail !== undefined),
        onQueued: (promote: () => void): void => {
          lane.promoteQueued = promote;
          if (lane.foregroundTail !== undefined) promote();
        },
      });
    const work = lane.tail.then(async (): Promise<ReaderCoreResultEvent> => {
      const event = await this.execute(scope, method, params, options, request);
      const state = event.data['state'];
      const token = params['token'];
      const prefetchScope: OperationScope = { sourceId, bookId, action: 'prefetch' };
      if (action === 'report' && typeof token === 'string' && this.completedPrefetch.has(this.receiptKey(prefetchScope)) &&
        (state === 'completed' || state === 'failed' || state === 'paused' || state === 'cancelled')) {
        const book = downloadKey(sourceId, bookId);
        const tokens = this.materialized.get(book) ?? new Set<string>();
        tokens.add(token);
        this.materialized.set(book, tokens);
      }
      return event;
    });
    const tail = work.then((): void => {}, (): void => {});
    lane.tail = tail;
    this.lanes.set(key, lane);
    if (!background) {
      // Advance the current request and its remaining receipt RPCs before the control takes its turn.
      lane.foregroundTail = tail;
      lane.promoteQueued?.();
    }
    void tail.then((): void => {
      if (lane.foregroundTail === tail) lane.foregroundTail = undefined;
      if (lane.tail === tail) this.lanes.delete(key);
    });
    return work;
  }

  private async execute(scope: OperationScope, method: string, params: JsonObject,
    options: BookRequestOptions | undefined, request: DownloadRequest): Promise<ReaderCoreResultEvent> {
    const action = scope.action;
    const key = this.receiptKey(scope);
    const previous = this.inFlight.get(key);
    if (previous !== undefined) {
      const prior = await this.reconcile(previous, options, request);
      this.inFlight.delete(key);
      if (action === 'prefetch') {
        if (JSON.stringify(previous.params['chapterRange']) === JSON.stringify(params['chapterRange'])) return prior;
        throw new DownloadReceiptPending();
      }
      if (action === 'report' && previous.scope.action === 'report' &&
        previous.params['token'] === params['token'] && previous.params['outcome'] === params['outcome'] &&
        previous.params['errorCode'] === params['errorCode']) return prior;
    }

    const observed = await this.query(scope, undefined, undefined, request);
    if (observed.head !== undefined) {
      const prior = (await this.query(scope, observed.head.operationId, undefined, request)).receipt;
      if (prior?.phase === 'pending') throw new DownloadReceiptPending();
      if (prior?.phase === 'committed') {
        if (action === 'prefetch') throw new DownloadReceiptPending();
        const priorScope: OperationScope = { sourceId: scope.sourceId, bookId: scope.bookId, chapterIndex: scope.chapterIndex, action: prior.action };
        await this.confirm(priorScope, prior, request);
      }
    }
    if (options?.shouldCancel?.() === true) throw new BookRequestNotDispatchedError('书籍请求已取消');
    const sequence = (observed.head?.sequence ?? 0) + 1;
    const operationId = this.operationId(sequence, action === 'prefetch' ? params['requestedAt'] as number : undefined,
      params['progressEvents'] === true);
    const exact: JsonObject = {};
    Object.assign(exact, params);
    exact['operationId'] = operationId;
    exact['sequence'] = sequence;
    const original: Original = { method, scope, params: exact, operationId, sequence };
    this.inFlight.set(key, original);
    const event = await this.reconcile(original, options, request, observed);
    this.inFlight.delete(key);
    return event;
  }

  async control(book: DownloadIdentity, chapterIndex: number, action: DownloadControl, background: boolean = false): Promise<JsonObject> {
    return (await this.requestExact(`cache.download.${action}`,
      { sourceId: book.sourceId, bookId: book.bookId, chapterIndex, now: Date.now() }, undefined, background)).data;
  }

  /** Read-only query for unsettled prefetch chapters without running `chapter.content` materialization. */
  async pendingTextPrefetchChapters(book: DownloadIdentity, current: () => boolean): Promise<DownloadChapterIdentity[]> {
    if (!current()) return [];
    const scope: OperationScope = { sourceId: book.sourceId, bookId: book.bookId, action: 'prefetch' };
    // Storage cleanup owns this read while chapter requests may be waiting
    // for that same cleanup inside the background lane.
    const head = (await this.query(scope, undefined, undefined, this.requestDirect)).head;
    if (!current() || head === undefined) return [];
    const prior = (await this.query(scope, head.operationId, undefined, this.requestDirect)).receipt;
    if (!current()) return [];
    if (prior === undefined) throw new DownloadReceiptPending();
    if (prior.phase === 'settled') return [];
    if (prior.data === undefined) throw new DownloadReceiptPending();
    const range = prior.data['chapterRange'];
    if (!Array.isArray(range) || range.length !== 2) return [];
    const start = range[0], end = range[1];
    if (typeof start !== 'number' || typeof end !== 'number' ||
      !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start) {
      return [];
    }
    const chapters: DownloadChapterIdentity[] = [];
    for (let chapterIndex = start; chapterIndex < end && chapters.length < 10000; chapterIndex += 1) {
      chapters.push({ sourceId: book.sourceId, bookId: book.bookId, chapterIndex });
    }
    return chapters;
  }

  async recoverTextPrefetch(book: DownloadIdentity, materialize: (data: JsonObject, legacySingle: boolean) => Promise<void>,
    current: () => boolean = (): boolean => true, options: PrefetchRecoveryOptions = {}): Promise<boolean> {
    const background = options.background !== false;
    const replayPending = options.replayPending !== false;
    if (await this.finishWithdrawnPrefetch(book, background)) {
      options.onReceiptResolved?.();
      return true;
    }
    const request = background ? this.request : this.requestDirect;
    const scope: OperationScope = { sourceId: book.sourceId, bookId: book.bookId, action: 'prefetch' };
    const head = (await this.query(scope, undefined, undefined, request)).head;
    const key = this.receiptKey(scope);
    if (head === undefined) { this.inFlight.delete(key); return true; }
    const prior = (await this.query(scope, head.operationId, undefined, request)).receipt;
    if (prior === undefined) throw new DownloadReceiptPending();
    if (prior.phase === 'settled') {
      // A settlement reply may have been lost. A prior settled head alone
      // cannot retire a new request that never reached Core.
      const sent = this.inFlight.get(key);
      if (sent?.operationId === head.operationId && sent.sequence === head.sequence) {
        const exact = (await this.query(scope, sent.operationId, sent.params, request)).receipt;
        const range = sent.params['chapterRange'];
        if (!current() || exact?.phase !== 'settled' || exact.binding.sequence !== sent.sequence ||
          exact.binding.payloadFingerprint !== head.payloadFingerprint || !Array.isArray(range) ||
          typeof range[0] !== 'number' || typeof range[1] !== 'number') throw new DownloadReceiptPending();
        await options.onInvalidated?.(range[0], range[1]);
        options.onReceiptResolved?.();
      }
      this.inFlight.delete(key);
      return true;
    }
    if (prior.data === undefined) throw new DownloadReceiptPending();
    this.assertIdentity(scope, prior.data);
    const timestamp = /^([0-9a-f]{8})-([0-9a-f]{4})-(7d1a|7d1b)-/.exec(head.operationId);
    const legacySingle = timestamp?.[3] === SINGLE_PREFETCH_TAG;
    if (prior.phase === 'pending') {
      const range = prior.data['chapterRange'];
      const pipeline = timestamp?.[3] === RANGE_PREFETCH_TAG;
      if (timestamp === null || !Array.isArray(range) || range.length !== 2 ||
        typeof range[0] !== 'number' || !Number.isSafeInteger(range[0]) || range[0] < 0 ||
        typeof range[1] !== 'number' || !Number.isSafeInteger(range[1]) || range[1] <= range[0] ||
        (!pipeline && range[1] !== range[0] + 1)) throw new DownloadReceiptPending();
      // This exact DTO can be recovered from Core's stored range and the
      // original UUID time field. Core verifies every field before replay.
      const params: JsonObject = { sourceId: book.sourceId, bookId: book.bookId, chapterRange: range, priority: 0,
        requestedAt: Number.parseInt(timestamp[1] + timestamp[2], 16), operationId: head.operationId, sequence: head.sequence };
      if (pipeline) params['progressEvents'] = true;
      const checked = await this.query(scope, head.operationId, params, request);
      if (!current() || checked.receipt === undefined) throw new DownloadReceiptPending();
      if (checked.receipt.phase === 'pending' && !checked.canResumeOriginal) {
        // Inspect before controlling, including later controls on a deferred range.
        if (!replayPending && !options.settlingWithdrawal) return false;
        const leases = checked.receipt.data?.['materializations'];
        // A retained job can replay an exact plan, but it cannot replace
        // that plan across a restart while the source is disabled.
        if (!await this.sourceEnabled(book.sourceId, current, request)) {
          const status = await this.status(book, current, background);
          if (!current() || status.raw['chapterStatesIncluded'] === false) throw new DownloadReceiptPending();
          if (this.hasUnpublishedWork(status, range[0], range[1], leases)) {
            throw new DownloadSourceDisabled();
          }
        }
        if (Array.isArray(leases) && leases.length > 0 && checked.receipt.data !== undefined) {
          await materialize(checked.receipt.data, legacySingle);
        }
        // A live owner or a source restored after the query can still
        // prevent settlement. Keep the original selection until Core agrees.
        await this.confirm(scope, checked.receipt, request);
        await options.onInvalidated?.(range[0], range[1]);
        this.inFlight.delete(this.receiptKey(scope));
        this.completedPrefetch.delete(this.receiptKey(scope));
        this.materialized.delete(downloadKey(book.sourceId, book.bookId));
        options.onReceiptResolved?.();
        return true;
      }
      const foreground = readerForegroundWork(this.runtime);
      const original: Original = { method: 'cache.book.prefetch', scope, params, operationId: head.operationId,
        sequence: head.sequence };
      if (checked.canResumeOriginal && (!replayPending || !foreground.isForeground())) {
        // A cold partial withdrawal can hand the range back to the live book job.
        // Replay only the DTO that Core just verified, as for a suspended live request.
        if (!replayPending) this.inFlight.set(key, original);
        return false;
      }
      let started = false;
      let deferred = false;
      const replay: DownloadRequest = (method, params, options): Promise<ReaderCoreResultEvent> => {
        if (method !== 'cache.book.prefetch') return request(method, params, options);
        if (!current()) return Promise.reject(new BookRequestNotDispatchedError('书籍请求已取消'));
        if (!foreground.isForeground()) {
          deferred = true;
          return Promise.reject(new BookRequestNotDispatchedError('下载将在前台继续'));
        }
        return request(method, params, { ...options,
          canDispatch: (): boolean => current() && foreground.isForeground(),
          onCoreAccepted: (): void => { started = true; },
          shouldCancel: (): boolean => {
            if (!started && !foreground.isForeground()) deferred = true;
            return !current() || deferred;
          },
        });
      };
      let result: ReaderCoreResultEvent;
      try { result = await this.reconcile(original, { timeoutMs: 300000 }, replay, checked); }
      catch (error) {
        if (deferred && error instanceof BookRequestNotDispatchedError) return false;
        throw error;
      }
      await materialize(result.data, legacySingle);
      await this.finishTextPrefetch(book, background);
      options.onReceiptResolved?.();
      return true;
    }
    await materialize(prior.data, legacySingle);
    // The original already committed. Losing this ACK must not turn a
    // normal completion into an invalidated pending range.
    this.inFlight.delete(key);
    await this.confirm(scope, prior, request);
    this.completedPrefetch.delete(this.receiptKey(scope));
    this.materialized.delete(downloadKey(book.sourceId, book.bookId));
    options.onReceiptResolved?.();
    return true;
  }

  // InProgress also covers published bodies awaiting Host materialization.
  // Those can finish offline with the tokens already in the original receipt.
  private hasUnpublishedWork(status: CacheBookStatus, start: number, end: number, leases: unknown): boolean {
    const published = new Set<number>();
    if (Array.isArray(leases)) {
      for (const lease of leases) {
        const index = record(lease)?.['chapterIndex'];
        if (typeof index === 'number') published.add(index);
      }
    }
    let covered = 0;
    for (const row of status.chapters) {
      if (row.index < start || row.index >= end) continue;
      covered++;
      if (row.state === undefined || row.state === 'queued') return true;
      if (published.has(row.index)) continue;
      if (row.state === 'inProgress') return true;
      if (row.state === 'failed') {
        // Only Core knows which failures finished the original plan. A
        // retryable message can equal a terminal label, even at the same
        // attempt count. Defer to replay unless the budget is exhausted.
        const attempts = row.raw['attempts'];
        if (typeof attempts !== 'number' || !Number.isSafeInteger(attempts) || row.maxAttempts === undefined ||
          row.maxAttempts === 0 || attempts < row.maxAttempts) return true;
      }
    }
    return covered !== end - start;
  }

  async isSourceEnabled(sourceId: string, current: () => boolean, background: boolean = true): Promise<boolean> {
    return this.sourceEnabled(sourceId, current, background ? this.request : this.requestDirect);
  }

  // Disabling a source temporarily invalidates the frozen plan. Settling
  // would refund its claims and discard the only resumable operation.
  private async sourceEnabled(sourceId: string, current: () => boolean, request: DownloadRequest): Promise<boolean> {
    const { data } = await request('source.list', { sourceId, includeBookSource: false },
      { canDispatch: current, shouldCancel: (): boolean => !current() });
    const sources = data['sources'];
    const source = Array.isArray(sources) && sources.length === 1 ? record(sources[0]) : undefined;
    if (!current() || source === undefined || source['sourceId'] !== sourceId || typeof source['enabled'] !== 'boolean' ||
      typeof source['sourceVersion'] !== 'string' || source['sourceVersion'].trim().length === 0) throw new DownloadReceiptPending();
    return source['enabled'];
  }

  async finishWithdrawnPrefetch(book: DownloadIdentity, background: boolean = true): Promise<boolean> {
    const scope: OperationScope = { sourceId: book.sourceId, bookId: book.bookId, action: 'prefetch' };
    const receipt = this.completedPrefetch.get(this.receiptKey(scope));
    const leases = receipt?.data?.['materializations'];
    const tokens = this.materialized.get(downloadKey(book.sourceId, book.bookId));
    if (!Array.isArray(leases) || leases.some(value => {
      const lease = record(value);
      const token = lease?.['token'];
      return lease?.['materializationCompleted'] !== true && (typeof token !== 'string' || tokens?.has(token) !== true);
    })) return false;
    await this.finishTextPrefetch(book, background);
    return true;
  }

  async finishTextPrefetch(book: DownloadIdentity, background: boolean = true): Promise<void> {
    const scope: OperationScope = { sourceId: book.sourceId, bookId: book.bookId, action: 'prefetch' };
    const key = this.receiptKey(scope);
    const prior = this.completedPrefetch.get(key);
    if (prior === undefined) throw new DownloadReceiptPending();
    await this.confirm(scope, prior, background ? this.request : this.requestDirect);
    this.completedPrefetch.delete(key);
    this.inFlight.delete(key);
    this.materialized.delete(downloadKey(book.sourceId, book.bookId));
  }

  private async reconcile(original: Original, options?: BookRequestOptions,
    request: DownloadRequest = this.request, initial?: ReceiptRead): Promise<ReaderCoreResultEvent> {
    const exact = (): Promise<ReceiptRead> => this.query(original.scope, original.operationId, original.params, request);
    let state = initial ?? await exact();
    if (initial === undefined && original.scope.action === 'prefetch') {
      // Cancelling the Host waiter can leave Core completing the original
      // prefetch. Observe its receipt before deciding whether to replay.
      const deadline = Date.now() + PREFETCH_OWNER_HANDOFF_MS;
      while (state.receipt?.phase === 'pending' && state.receipt.binding.sequence === original.sequence && !state.canResumeOriginal) {
        if (options?.shouldCancel?.() === true) throw new BookRequestNotDispatchedError('书籍请求已取消');
        const waitMs = Math.min(PREFETCH_OWNER_POLL_MS, deadline - Date.now());
        if (waitMs <= 0) break;
        await new Promise<void>((resolve): void => { setTimeout(resolve, waitMs); });
        if (options?.shouldCancel?.() === true) throw new BookRequestNotDispatchedError('书籍请求已取消');
        const remainingMs = deadline - Date.now();
        if (remainingMs <= 0) break;
        // This short read has its own deadline instead of queueing behind
        // unrelated background downloads. Wire replay still uses its lane.
        state = await this.query(original.scope, original.operationId, original.params, this.requestDirect,
          { timeoutMs: remainingMs, shouldCancel: options?.shouldCancel });
        if (state.receipt === undefined) throw new DownloadReceiptPending();
      }
    }
    let event: ReaderCoreResultEvent | undefined;
    if (state.canResumeOriginal || (state.receipt === undefined && (state.head?.sequence ?? 0) < original.sequence)) {
      try { event = await request(original.method, original.params, options); }
      catch (error) {
        if (initial !== undefined && error instanceof BookRequestNotDispatchedError) {
          if (initial.receipt === undefined) this.inFlight.delete(this.receiptKey(original.scope));
          throw error;
        }
        state = await exact();
        if (state.receipt === undefined && (state.head?.sequence ?? 0) < original.sequence) {
          this.inFlight.delete(this.receiptKey(original.scope));
          throw error;
        }
        if (state.receipt?.phase === 'pending') throw error;
      }
      if (event !== undefined) state = await exact();
    }
    const receipt = state.receipt;
    if (receipt === undefined || receipt.phase === 'pending' || receipt.action !== original.scope.action || receipt.binding.sequence !== original.sequence || receipt.data === undefined) {
      throw new DownloadReceiptPending();
    }
    this.assertIdentity(original.scope, receipt.data);
    if (original.scope.action === 'prefetch') this.completedPrefetch.set(this.receiptKey(original.scope), receipt);
    else await this.confirm(original.scope, receipt, request);
    // The terminal receipt is the authoritative original result after an unknown ACK.
    return { type: 'result', protocolVersion: 1, requestId: event?.requestId ?? 0, data: receipt.data };
  }

  private async query(scope: OperationScope, operationId?: string, expected?: JsonObject,
    request: DownloadRequest = this.request, options?: BookRequestOptions): Promise<ReceiptRead> {
    const params = this.scopeParams(scope);
    if (operationId !== undefined) params['operationId'] = operationId;
    if (expected !== undefined) params['expected'] = { action: scope.action, params: expected };
    const data = (await request('cache.download.operation.query', params, options)).data;
    const stored = record(data['receipt']);
    if (data['receipt'] !== null && data['receipt'] !== undefined && stored === undefined)
      throw new Error('下载回执无效');
    return { head: binding(data['head']), receipt: stored === undefined ? undefined :
      this.receipt(scope, stored, operationId), canResumeOriginal: data['canResumeOriginal'] === true };
  }

  private receipt(scope: OperationScope, stored: JsonObject, operationId?: string): Receipt {
    const exact = binding(stored['binding']);
    const phase = stored['phase'];
    const action = stored['action'];
    if (exact === undefined || exact.operationId !== operationId ||
      (action !== 'prefetch' && action !== 'report' && action !== 'pause' && action !== 'resume' && action !== 'cancel') ||
      (scope.chapterIndex === undefined) !== (action === 'prefetch') ||
      (phase !== 'pending' && phase !== 'committed' && phase !== 'settled')) throw new Error('下载回执与原操作不匹配');
    return { binding: exact, action, phase, data: record(stored['data']) };
  }

  private async confirm(scope: OperationScope, receipt: Receipt, request: DownloadRequest = this.request): Promise<void> {
    if (receipt.phase === 'settled') return;
    const params = this.scopeParams(scope);
    params['operationId'] = receipt.binding.operationId;
    params['sequence'] = receipt.binding.sequence;
    params['payloadFingerprint'] = receipt.binding.payloadFingerprint;
    const data = (await request('cache.download.operation.settle', params)).data;
    const settled = this.receipt(scope, data, receipt.binding.operationId);
    if (settled.phase !== 'settled' || settled.action !== scope.action || settled.binding.sequence !== receipt.binding.sequence ||
      settled.binding.payloadFingerprint !== receipt.binding.payloadFingerprint) throw new Error('下载结算回执与原操作不匹配');
  }

  private operationId(sequence: number, requestedAt?: number, pipeline: boolean = false): string {
    const random = util.generateRandomUUID().toLowerCase();
    if (requestedAt === undefined) return `${random}/${sequence}`;
    const time = requestedAt.toString(16).padStart(12, '0');
    const tag = pipeline ? RANGE_PREFETCH_TAG : SINGLE_PREFETCH_TAG;
    return `${time.slice(0, 8)}-${time.slice(8)}-${tag}-${random.slice(19)}/${sequence}`;
  }

  private readonly request: DownloadRequest = (method, params, options) => this.runtime.requestBook !== undefined ?
    this.runtime.requestBook(method, params, options, 'background') : this.requestDirect(method, params, options);

  private readonly requestDirect: DownloadRequest = (method, params, options) => this.runtime.request(method, params, options);

  private receiptKey(scope: OperationScope): string {
    return JSON.stringify([scope.sourceId, scope.bookId, scope.chapterIndex]);
  }

  private scopeParams(scope: OperationScope): JsonObject {
    const params: JsonObject = { sourceId: scope.sourceId, bookId: scope.bookId, action: scope.action };
    if (scope.chapterIndex !== undefined) params['chapterIndex'] = scope.chapterIndex;
    return params;
  }

  private assertIdentity(scope: OperationScope, data: JsonObject): void {
    if (data['sourceId'] !== scope.sourceId || data['bookId'] !== scope.bookId ||
      (scope.chapterIndex !== undefined && data['chapterIndex'] !== scope.chapterIndex)) throw new Error('下载结果与当前书籍不匹配');
  }

  /** A failed summary must not republish warm text or discard unrelated shelf and offline evidence. */
  async unlistedForDisplay(books: ShelfBook[], current: () => boolean): Promise<ShelfBook[]> {
    try { return await this.qualifyUnlisted(books, current, true); }
    catch (error) {
      if (!current()) throw error;
      console.warn('Download media lookup unavailable');
      return books.map(book => book.addedAt === 0 && book.sourceId !== 'local' ? unlistedMedia(book) : book);
    }
  }

  /** One source snapshot per reload. A one-source refresh stays targeted. */
  private async qualifyUnlisted(books: ShelfBook[], current: () => boolean, background: boolean): Promise<ShelfBook[]> {
    const needsSource = (book: ShelfBook): boolean =>
      book.sourceId !== 'local' && (book.addedAt === 0 || bookshelfSourceNameNeedsLookup(book.sourceId, book.sourceName ?? ''));
    const ids = new Set(books.filter(needsSource).map(book => book.sourceId));
    if (ids.size === 0) return books;
    if (!current()) throw new BookRequestNotDispatchedError('书籍请求已取消');
    const params: JsonObject = { includeBookSource: false };
    if (ids.size === 1) params['sourceId'] = Array.from(ids)[0];
    const request = background ? this.request : this.requestDirect;
    const sources = (await request('source.list', params, { canDispatch: current, shouldCancel: (): boolean => !current() })).data['sources'];
    if (!current()) throw new BookRequestNotDispatchedError('书籍请求已取消');
    const registry = new Map<string, JsonObject | undefined>();
    if (Array.isArray(sources)) {
      for (const value of sources) {
        const source = record(value);
        const id = source?.['sourceId'];
        if (typeof id === 'string' && ids.has(id)) registry.set(id, registry.has(id) ? undefined : source);
      }
    }
    return books.map((book: ShelfBook): ShelfBook => {
      if (!ids.has(book.sourceId)) return book;
      const source = registry.get(book.sourceId);
      if (book.addedAt === 0) return unlistedMedia(book, source);
      if (resolveReadableSourceName(book.sourceId, book.sourceName) !== undefined) return book;
      const sourceName = source !== undefined ? resolveReadableSourceName(book.sourceId, source['name']) : undefined;
      return sourceName !== undefined ? { ...book, sourceName } : book;
    });
  }

  /** Re-read only a targeted lightweight book. The full shelf projection already includes all known media. */
  async qualifyBook(book: ShelfBook, current: () => boolean, background: boolean = false,
    fromReader: boolean = false): Promise<ShelfBook> {
    if (book.sourceId === 'local' || (!fromReader && book.addedAt !== 0 && book.contentKind !== undefined)) return book;
    if (!current()) throw new BookRequestNotDispatchedError('书籍请求已取消');
    const request = background ? this.request : this.requestDirect;
    const data = (await request('bookshelf.get', { sourceId: book.sourceId, bookId: book.bookId },
      { canDispatch: current, shouldCancel: (): boolean => !current() })).data;
    if (!current()) throw new BookRequestNotDispatchedError('书籍请求已取消');
    if (data['book'] === null) {
      if (book.addedAt !== 0) return downloadBookWithoutShelfEntry(book);
      return (await this.qualifyUnlisted([book], current, background))[0];
    }
    const exact = record(data['book']);
    if (exact === undefined || exact['sourceId'] !== book.sourceId || exact['bookId'] !== book.bookId ||
      typeof exact['addedAt'] !== 'number' || (!fromReader && exact['addedAt'] !== book.addedAt))
      throw new Error('书籍已重建，请重新选择');
    const kind = exact['contentKind'];
    const contentKind = kind === 'text' || kind === 'manga' || kind === 'audio' ? kind : undefined;
    const sourceName = exact['sourceName'] === undefined
      ? resolveReadableSourceName(book.sourceId, book.sourceName)
      : resolveReadableSourceName(book.sourceId, exact['sourceName']);
    return { ...book, addedAt: exact['addedAt'], contentKind, sourceName };
  }

  async rows(input: ShelfBook, current: () => boolean, background: boolean = true,
    targeted: boolean = true): Promise<DownloadBookView> {
    const book = targeted && (input.contentKind === undefined || input.addedAt === 0) ?
      await this.qualifyBook(input, current, background) : input;
    const result = new DownloadBookView(book);
    if (book.sourceId === 'local') {
      // Local books never enter the cache table; skip the wasted cache.book.status RPC.
      const toc = await loadLocalReadingToc(this.runtime, book.bookId, current);
      result.chapters = toc.entries.map(row => new DownloadChapter(row.index, row.title, '',
        row.navigable !== false, 'completed', row.navigable !== false));
      result.chapters.sort((left, right) => left.index - right.index);
      result.ready = true;
      result.confirmed = true;
      return result;
    }
    const status = await this.status(book, current, background);
    const manga = book.contentKind === 'manga' || (book.contentKind === undefined &&
      status.chapters.some(chapter => chapter.mangaManifestVersion !== undefined));
    if (manga) result.kind = 'manga';
    result.chapters = status.chapters.map(row => {
      const url = row.url ?? '';
      const navigable = row.navigable !== false && url.length > 0;
      const cachedText = navigable && result.kind === 'text' && row.mangaManifestVersion === undefined && (row.cachedBytes ?? 0) > 0;
      return new DownloadChapter(row.index, row.title ?? '', url, navigable, row.state ?? 'missing',
        cachedText && row.state === 'completed', cachedText, row.mangaManifestVersion);
    });
    if (manga) {
      const request = background ? this.request : this.requestDirect;
      const shouldQueryRetention = this.runtime.supportsCoreCapability?.('manga.offline.v1') !== false &&
        status.chapters.some(row => row.mangaManifestVersion !== undefined &&
          (row.state === 'completed' || row.state === 'cached' || row.state === 'paused' ||
            row.state === 'failed' || row.state === 'cancelled'));
      if (shouldQueryRetention) {
        const retData = (await request('manga.retention.list', { sourceId: book.sourceId, bookId: book.bookId },
          { canDispatch: current, shouldCancel: (): boolean => !current() })).data;
        if (!current()) throw new BookRequestNotDispatchedError('书籍请求已取消');
        const rawRetentions = retData['retentions'];
        if (Array.isArray(rawRetentions)) {
          const retainedIds = new Set<string>();
          for (const rawRow of rawRetentions) {
            const row = record(rawRow);
            const chapterIdentity = record(row?.['chapter']);
            const id = chapterIdentity?.['chapterId'];
            if (chapterIdentity?.['sourceId'] === book.sourceId && chapterIdentity?.['bookId'] === book.bookId &&
              typeof id === 'string' && id.length > 0) {
              retainedIds.add(id);
            }
          }
          for (const chapter of result.chapters) {
            chapter.retained = retainedIds.has(chapter.chapterId);
          }
        }
      }
      const client = new MangaSessionClient(this.runtime);
      const candidates = status.chapters.filter(row => row.mangaManifestVersion !== undefined &&
        (row.state === 'completed' || row.state === 'cached'));
      const byIndex = new Map(result.chapters.map(row => [row.index, row]));
      for (let index = 0; index < candidates.length && current(); index += 4) {
        await Promise.all(candidates.slice(index, index + 4).map(async row => {
          const chapter = byIndex.get(row.index);
          if (chapter === undefined || !chapter.navigable) return;
          const entry = (await client.entry(book.sourceId, book.bookId, row.index, current))?.chapter.manifest;
          if (entry === undefined || entry.chapter.chapterId !== chapter.chapterId ||
            entry.manifestVersion !== row.mangaManifestVersion) return;
          chapter.saved = await this.images.isOfflineImageChapterComplete({
            sourceId: book.sourceId, bookId: book.bookId, chapterIndex: row.index, chapterId: chapter.chapterId,
            contentVersion: entry.manifestVersion, mangaDecodeRevision: entry.decodeRevision,
          }, true, current) === true;
        }));
      }
    }
    result.chapters.sort((left, right) => left.index - right.index);
    result.ready = status.raw['tocAvailable'] === true;
    result.sourceVersion = typeof status.raw['sourceVersion'] === 'string' ? status.raw['sourceVersion'] : undefined;
    result.catalogVersion = typeof status.raw['catalogVersion'] === 'string' ? status.raw['catalogVersion'] : undefined;
    result.confirmed = true;
    return result;
  }
}

export class DownloadChapter {
  readonly index: number;
  readonly title: string;
  readonly chapterId: string;
  readonly navigable: boolean;
  readonly state: LocalReadingDownloadState;
  saved: boolean;
  retained: boolean;
  private readonly cachedText: boolean;
  readonly manifestVersion?: string;

  constructor(index: number, title: string, chapterId: string, navigable: boolean, state: LocalReadingDownloadState,
    saved: boolean, cachedText: boolean = false, manifestVersion?: string, retained?: boolean) {
    this.index = index;
    this.title = title;
    this.chapterId = chapterId;
    this.navigable = navigable;
    this.state = state;
    this.saved = saved;
    this.retained = retained ?? (manifestVersion === undefined ? saved : false);
    this.cachedText = cachedText;
    this.manifestVersion = manifestVersion;
  }

  readable(): boolean { return this.saved || this.cachedText; }

  label(): string {
    if (this.saved) return this.manifestVersion !== undefined && !this.retained ? '普通缓存' : '已下载';
    if (this.state === 'queued') return '等待中';
    if (this.state === 'inProgress') return '下载中';
    if (this.state === 'paused') return '已暂停';
    if (this.state === 'failed') return this.cachedText ? '正文可读，下载待修复' : '下载失败';
    if (this.state === 'cached') return '待修复';
    return this.navigable ? '未下载' : '';
  }
}

export class DownloadBookView {
  readonly key: string;
  kind: 'text' | 'manga' | 'audio' | undefined;
  chapters: DownloadChapter[] = [];
  ready: boolean = false;
  confirmed: boolean = false;
  error: string = '';
  sourceVersion?: string;
  catalogVersion?: string;

  readonly book: ShelfBook;

  constructor(book: ShelfBook) {
    this.book = book;
    this.key = downloadKey(book.sourceId, book.bookId);
    this.kind = book.sourceId === 'local' ? book.contentKind ?? 'text' : book.contentKind;
  }

  saved(): number { return this.chapters.filter(chapter => chapter.navigable && chapter.saved).length; }
  total(): number { return this.chapters.filter(chapter => chapter.navigable).length; }
  running(): boolean { return this.chapters.some(chapter => chapter.navigable && (chapter.state === 'queued' || chapter.state === 'inProgress')); }
  hasQueued(): boolean { return this.chapters.some(chapter => chapter.navigable && chapter.state === 'queued'); }
  hasInProgress(): boolean { return this.chapters.some(chapter => chapter.navigable && chapter.state === 'inProgress'); }
  hasPaused(): boolean { return this.chapters.some(chapter => chapter.navigable && chapter.state === 'paused'); }
  hasFailed(): boolean { return this.chapters.some(chapter => chapter.navigable && chapter.state === 'failed'); }
  hasRetained(): boolean { return this.chapters.some(chapter => chapter.navigable && chapter.retained); }
}

export function formatDownloadStorageBytes(bytes: number | undefined): string {
  if (bytes === undefined) return '—';
  if (bytes >= 1024 ** 3) return `${(bytes / (1024 ** 3)).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / (1024 ** 2)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}
