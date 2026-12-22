import util from '@ohos.util';
import { BookRequestNotDispatchedError, type BookRequestOptions } from '../../../common/BookRequestTypes';
import { registerLibraryActivationCacheReset } from '../../../common/ReaderLibraryActivationRegistry';
import type { LocalReadingAnchor, LocalReadingLayout, LocalReadingProgress, LocalReadingProgressState } from '../../../common/reading/LocalReadingFlowTypes';
import { RemoteReadingGatewayError, type RemoteReadingIdentity } from '../../../common/reading/RemoteReadingContract';
import type { ReadingGatewayRuntime } from './ReadingGatewayRuntime';
import { ReadingPositionGateway, readingProgressWriteDidNotExecute, readingProgressWriteFailure, type ReadingPositionSaveRequest, type ReadingProgressSettlement } from './ReadingPositionGateway';

const HOST_CORE_REQUEST_TIMEOUT_PATTERN = /^Reader-Core request timed out: \d+$/;

function isHostCoreRequestTimeout(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 6 && current !== undefined; depth += 1) {
    if (current instanceof Error && HOST_CORE_REQUEST_TIMEOUT_PATTERN.test(current.message)) {
      return true;
    }
    if (current instanceof RemoteReadingGatewayError && current.causeValue !== current) {
      current = current.causeValue;
      continue;
    }
    break;
  }
  return false;
}

/** A source switch has its own Core transaction receipt and does not accept operationId. */
export interface ReadingSessionProgressReceipt extends LocalReadingProgress {
  sourceSwitchTransactionId?: string;
  sourceCanonicalHistorical?: boolean;
}

export interface ReadingSessionProgressAccess {
  receiptIsCurrent: (stored: LocalReadingProgress) => Promise<boolean>;
  write: (title: string | undefined, anchor: LocalReadingAnchor, layout: LocalReadingLayout,
    isCurrent: () => boolean, expectedProgressRevision: string, dispatch: BookRequestOptions) => Promise<LocalReadingProgress>;
}

class PresentedProgressIntent {
  readonly title: string | undefined;
  readonly anchor: LocalReadingAnchor;
  readonly layout: LocalReadingLayout;
  readonly valid: () => boolean;
  readonly sourceSwitch: ReadingSessionProgressAccess | undefined;
  readonly transferOnHandoff: boolean;
  readonly sessionId: string | undefined;
  baseline: LocalReadingProgressState | undefined;
  firstUncertainty: Error | undefined;
  awaitingAdmission: boolean = false;
  admitted: () => boolean;
  request: ReadingPositionSaveRequest | undefined;
  dispatched: boolean = false;
  uncertain: boolean = false;
  background: boolean = false;
  rejected: boolean = false;
  completion: Promise<LocalReadingProgress>;
  resolve: (progress: LocalReadingProgress) => void = (): void => {};
  reject: (reason: Error) => void = (): void => {};

  constructor(title: string | undefined, anchor: LocalReadingAnchor, layout: LocalReadingLayout,
    valid: () => boolean, sourceSwitch: ReadingSessionProgressAccess | undefined, admitted: () => boolean,
    baseline: LocalReadingProgressState | undefined, transferOnHandoff: boolean,
    sessionId: string | undefined = undefined) {
    this.title = title;
    this.anchor = { ...anchor };
    if (anchor.retainedProgressReceipt !== undefined) this.anchor.retainedProgressReceipt = { ...anchor.retainedProgressReceipt };
    if (anchor.directoryTargetProof !== undefined) this.anchor.directoryTargetProof = { ...anchor.directoryTargetProof };
    this.layout = { ...layout };
    this.valid = valid;
    this.sourceSwitch = sourceSwitch;
    this.admitted = admitted;
    this.baseline = baseline;
    this.transferOnHandoff = transferOnHandoff;
    this.sessionId = sessionId;
    this.completion = new Promise<LocalReadingProgress>((resolve, reject): void => {
      this.resolve = resolve;
      this.reject = (reason: Error): void => { this.rejected = true; reject(reason); };
    });
    void this.completion.catch((): void => {});
  }
}

interface RuntimeProgressOwners {
  acceptingNew: boolean;
  activationGeneration: number;
  readonly books: Map<string, ReadingSessionProgressOwner>;
}

interface ConfirmedRevisionTransition {
  readonly fromRevision: string;
  readonly toRevision: string;
}

const owners: WeakMap<ReadingGatewayRuntime, RuntimeProgressOwners> = new WeakMap();

function runtimeProgressOwners(runtime: ReadingGatewayRuntime): RuntimeProgressOwners {
  let progress = owners.get(runtime);
  if (progress === undefined) {
    const created: RuntimeProgressOwners = { acceptingNew: true, activationGeneration: 0, books: new Map() };
    owners.set(runtime, created);
    registerLibraryActivationCacheReset((): void => {
      created.activationGeneration += 1;
      const snapshot = Array.from(created.books.values());
      created.books.clear();
      for (const owner of snapshot) owner.retire();
    }, runtime);
    progress = created;
  }
  return progress;
}

/** One in-flight request and the latest unsent presentation, sharing the source-switch serial lane. */
export class ReadingSessionProgressOwner {
  private readonly runtime: ReadingGatewayRuntime;
  private readonly identity: RemoteReadingIdentity;
  private readonly position: ReadingPositionGateway;
  private readonly activationGeneration: number;
  private registered: boolean = true;
  private liveSessions: number = 0;
  private readonly serialize: (operation: () => Promise<void>) => Promise<void>;
  private retired: boolean = false;
  private acceptingNew: boolean = true;
  private active: PresentedProgressIntent | undefined;
  private tail: PresentedProgressIntent | undefined;
  private work: Promise<LocalReadingProgress | undefined> | undefined;
  private serialBoundaries: number = 0;
  private backgroundTimer: number = -1;
  private backgroundAttempts: number = 0;
  private readonly lastConfirmedTransitions: Map<string, ConfirmedRevisionTransition> = new Map();

  constructor(runtime: ReadingGatewayRuntime, sourceId: string, bookId: string,
    serialize?: (operation: () => Promise<void>) => Promise<void>) {
    this.runtime = runtime;
    this.identity = { sourceId, bookId };
    this.position = new ReadingPositionGateway(runtime);
    this.serialize = serialize ?? ((operation: () => Promise<void>): Promise<void> => this.position.runSerial(operation));
    this.activationGeneration = runtimeProgressOwners(runtime).activationGeneration;
  }

  freezeAdmission(): void {
    this.acceptingNew = false;
  }

  retire(): void {
    this.retired = true;
    this.acceptingNew = false;
    this.active?.reject(new Error('READING_PRESENTED_PROGRESS_INVALIDATED'));
    this.tail?.reject(new Error('READING_PRESENTED_PROGRESS_INVALIDATED'));
    this.active = undefined;
    this.tail = undefined;
    this.clearBackgroundTimer();
    this.lastConfirmedTransitions.clear();
    this.releaseRegistry();
  }

  private isIdle(): boolean {
    return this.active === undefined && this.tail === undefined && this.work === undefined &&
      this.serialBoundaries === 0 && this.backgroundTimer === -1;
  }

  private releaseRegistry(): void {
    const key = JSON.stringify([this.identity.sourceId, this.identity.bookId]);
    const books = owners.get(this.runtime)?.books;
    if (books?.get(key) === this) books.delete(key);
    this.lastConfirmedTransitions.clear();
    this.registered = false;
  }

  isDetachedIdleSameActivation(): boolean {
    if (this.retired || this.registered || !this.isIdle()) return false;
    const progress = runtimeProgressOwners(this.runtime);
    return progress.acceptingNew && this.activationGeneration === progress.activationGeneration;
  }

  allocateSessionId(): string {
    return `session-${util.generateRandomUUID()}`;
  }

  acquireSession(_sessionId?: string): void {
    if (this.retired) return;
    this.ensureRegistered();
    if (this.retired) return;
    this.liveSessions += 1;
  }

  releaseSession(sessionId?: string): void {
    if (sessionId !== undefined && this.active?.sessionId !== sessionId && this.tail?.sessionId !== sessionId) {
      this.lastConfirmedTransitions.delete(sessionId);
    }
    if (this.liveSessions > 0) this.liveSessions -= 1;
    this.releaseIfIdle();
  }

  releaseIfIdle(): void {
    if (!this.retired && this.registered && this.liveSessions === 0 && this.isIdle()) {
      this.releaseRegistry();
    }
  }

  private ensureRegistered(): void {
    if (this.retired || this.registered) return;
    const progress = runtimeProgressOwners(this.runtime);
    if (!progress.acceptingNew || this.activationGeneration !== progress.activationGeneration) {
      this.retire();
      return;
    }
    const key = JSON.stringify([this.identity.sourceId, this.identity.bookId]);
    const existing = progress.books.get(key);
    if (existing !== undefined && existing !== this) {
      this.retire();
      return;
    }
    if (existing === undefined) progress.books.set(key, this);
    this.registered = true;
  }

  async runSerial(operation: () => Promise<void>): Promise<void> {
    this.assertCurrent();
    this.ensureRegistered();
    this.assertCurrent();
    this.serialBoundaries += 1;
    try {
      await this.serialize(async (): Promise<void> => {
        await this.drain();
        this.assertCurrent();
        await operation();
      });
    } finally {
      this.serialBoundaries -= 1;
      this.releaseIfIdle();
    }
  }

  pendingProgress(): LocalReadingProgressState | undefined {
    const intent = this.tail ?? this.active;
    if (intent === undefined || !intent.valid() || (!intent.dispatched && !intent.admitted())) return undefined;
    const anchor = intent.anchor;
    return { kind: 'restored', presentationPending: true, progress: {
      bookId: this.identity.bookId, chapterIndex: anchor.chapterIndex, chapterOffset: anchor.chapterOffset,
      chapterProgress: anchor.chapterProgress, bodyVersion: anchor.bodyVersion, processingVersion: anchor.processingVersion,
      updatedAt: intent.baseline?.kind === 'restored' ? intent.baseline.progress.updatedAt : 0,
    } };
  }

  persistPresented(title: string | undefined, anchor: LocalReadingAnchor, layout: LocalReadingLayout,
    sourceSwitch?: ReadingSessionProgressAccess, admitted: () => boolean = (): boolean => true,
    baseline?: LocalReadingProgressState, transferOnHandoff: boolean = true,
    sessionId?: string): Promise<LocalReadingProgress> {
    if (this.retired || !this.acceptingNew) return Promise.reject(new Error('READING_PRESENTED_PROGRESS_INVALIDATED'));
    if (this.serialBoundaries > 0) return Promise.reject(anchor.retainedProgressReceipt !== undefined ?
      new BookRequestNotDispatchedError('READING_RETAINED_RECENCY_NOT_DISPATCHED') :
      new Error('READING_PRESENTED_PROGRESS_TRANSACTION_PENDING'));
    if (!admitted()) return Promise.reject(new Error('READING_PRESENTED_PROGRESS_SUPERSEDED'));
    this.ensureRegistered();
    if (this.retired || !this.acceptingNew) return Promise.reject(new Error('READING_PRESENTED_PROGRESS_INVALIDATED'));
    const valid = this.runtime.readingEntryPreparations?.().captureContentValidity(
      this.identity.sourceId, this.identity.bookId, true) ?? ((): boolean => true);
    const intent = new PresentedProgressIntent(title, anchor, layout, valid, sourceSwitch, admitted, baseline,
      transferOnHandoff, sessionId);
    this.tail?.reject(new Error('READING_PRESENTED_PROGRESS_SUPERSEDED'));
    this.tail = intent;
    this.startDrain();
    return intent.completion;
  }

  /** Transfer admitted work before the visible session is retired. */
  handoff(sessionId?: string): void {
    for (const intent of [this.active, this.tail]) {
      if (intent === undefined) continue;
      if (sessionId !== undefined && intent.sessionId !== sessionId) continue;
      // An unseen playback destination still needs its live owner to dispatch.
      // An existing dispatch keeps its receipt and retry identity.
      if (intent.transferOnHandoff && intent.admitted()) intent.admitted = (): boolean => true;
      intent.background = intent.transferOnHandoff || intent.dispatched;
    }
    this.backgroundAttempts = 0;
    if (!this.retired) this.startDrain();
  }

  async awaitPersistence(): Promise<LocalReadingProgress | undefined> {
    this.assertCurrent();
    let confirmed: LocalReadingProgress | undefined;
    try {
      confirmed = await this.work;
    } catch (error) {
      this.assertCurrent();
      if (this.active === undefined && this.tail === undefined) throw error;
      // An explicit flush is a retry boundary for the existing request.
    }
    this.assertCurrent();
    return this.active === undefined && this.tail === undefined ? confirmed : this.startDrain();
  }

  private startDrain(): Promise<LocalReadingProgress | undefined> {
    if (this.work !== undefined) return this.work;
    const operation = this.inLane();
    this.work = operation;
    void operation.then((): void => {
      this.work = undefined;
      this.clearBackgroundTimer();
      // A producer can enqueue in the gap between drain completion and lane release.
      if (!this.retired && this.tail !== undefined && this.serialBoundaries === 0) this.startDrain();
      else this.releaseIfIdle();
    }, (): void => {
      this.work = undefined;
      if (!this.retired && this.tail !== undefined && !this.tail.rejected && this.serialBoundaries === 0) this.startDrain();
      else {
        this.scheduleBackground();
        this.releaseIfIdle();
      }
    });
    return operation;
  }

  private async inLane(): Promise<LocalReadingProgress | undefined> {
    let confirmed: LocalReadingProgress | undefined;
    await this.serialize(async (): Promise<void> => { confirmed = await this.drain(); });
    return confirmed;
  }

  private async drain(): Promise<LocalReadingProgress | undefined> {
    let confirmed: LocalReadingProgress | undefined;
    await this.runtime.background?.drainLegacyReadingProgress(this.identity.sourceId, this.identity.bookId);
    while (!this.retired && (this.active !== undefined || this.tail !== undefined)) {
      if (this.active === undefined) {
        this.active = this.tail;
        this.tail = undefined;
      }
      const intent = this.active as PresentedProgressIntent;
      const alreadyUncertain = intent.uncertain;
      try {
        let progress: LocalReadingProgress;
        try {
          progress = await this.execute(intent);
        } catch (error) {
          if (this.retired) return undefined;
          if (!intent.uncertain || alreadyUncertain || this.tail === undefined) throw error;
          // One immediate reconciliation lets an already queued newer position proceed.
          if (intent.sourceSwitch !== undefined) intent.reject(error as Error);
          progress = await this.execute(intent);
        }
        if (this.retired) return undefined;
        this.active = undefined;
        if (!intent.valid() && intent.sourceSwitch === undefined) {
          intent.reject(new Error('READING_PRESENTED_PROGRESS_INVALIDATED'));
          continue;
        }
        confirmed = progress;
        if (intent.request?.expectedProgressRevision && progress.progressRevision) {
          this.lastConfirmedTransitions.set(intent.sessionId ?? '', {
            fromRevision: intent.request.expectedProgressRevision,
            toRevision: progress.progressRevision,
          });
        }
        const tail = this.tail;
        if (tail !== undefined && tail.sessionId === intent.sessionId &&
          tail.baseline?.progressRevision !== undefined &&
          tail.baseline.progressRevision === intent.request?.expectedProgressRevision && progress.progressRevision &&
          intent.sourceSwitch === undefined && tail.sourceSwitch === undefined && tail.anchor.retainedProgressReceipt === undefined) {
          // The tail may inherit only the exact commit from the same session that advanced its captured baseline.
          // Preparation still checks that this receipt is the live Core revision.
          tail.baseline = { kind: 'restored', progress, progressRevision: progress.progressRevision };
        }
        intent.resolve(progress);
        if (intent.background && intent.valid() && (progress as ReadingSessionProgressReceipt).sourceCanonicalHistorical !== true) {
          try {
            this.runtime.bookAcquisitions?.().backgroundReadingProgressConfirmed(this.identity.sourceId, this.identity.bookId);
          } catch (_) {
            // A projection observer cannot revoke Core's receipt.
          }
        }
      } catch (error) {
        if (this.retired) return undefined;
        if (!intent.dispatched && intent.anchor.retainedProgressReceipt !== undefined) {
          intent.reject(new BookRequestNotDispatchedError('READING_RETAINED_RECENCY_NOT_DISPATCHED'));
        } else if (intent.firstUncertainty !== undefined && !intent.uncertain) {
          intent.reject(intent.firstUncertainty);
        } else if (!intent.dispatched && this.tail !== undefined) {
          intent.reject(new Error('READING_PRESENTED_PROGRESS_SUPERSEDED'));
        } else {
          intent.reject(error as Error);
        }
        if (intent.uncertain) {
          this.tail?.reject(error as Error);
          throw error;
        }
        if (this.tail === undefined && intent.valid() && intent.admitted() &&
          (intent.awaitingAdmission || (intent.sourceSwitch !== undefined && error instanceof BookRequestNotDispatchedError))) {
          throw error;
        }
        this.active = undefined;
        if (this.tail === undefined && intent.anchor.retainedProgressReceipt === undefined) throw error;
      }
    }
    return confirmed;
  }

  private async execute(intent: PresentedProgressIntent): Promise<LocalReadingProgress> {
    intent.awaitingAdmission = false;
    let request = intent.request ?? await this.prepare(intent);
    if (intent.sourceSwitch !== undefined) return this.writeSourceSwitch(intent, request, intent.sourceSwitch);

    const previouslyUncertain = intent.uncertain;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      this.assertCurrent();
      let receipt = intent.uncertain ? await this.position.reconcileSave(request) : undefined;
      if (intent.uncertain && receipt === undefined && !intent.valid()) {
        receipt = await this.reconcileAfterCasFence(request, new Error('READING_PRESENTED_PROGRESS_OPERATION_UNRESOLVED'));
        if (receipt === undefined) {
          intent.uncertain = false;
          throw new Error('READING_PRESENTED_PROGRESS_INVALIDATED');
        }
      }
      const settlement = receipt ?? await this.position.save(request);
      if (settlement.kind === 'committed') return settlement.progress;
      if (settlement.kind === 'unknown') {
        intent.dispatched = true;
        intent.uncertain = true;
        intent.firstUncertainty = intent.firstUncertainty ?? settlement.error;
        throw settlement.error;
      }

      const superseded = settlement.reason === 'READING_PROGRESS_OPERATION_SUPERSEDED';
      const casChanged = settlement.reason === 'READING_PROGRESS_CHANGED';
      if (previouslyUncertain && !superseded) {
        const lateReceipt = await this.reconcileAfterCasFence(request, settlement.error);
        if (lateReceipt?.kind === 'committed') return lateReceipt.progress;
      }
      intent.awaitingAdmission = !previouslyUncertain && intent.background && settlement.reason === 'NON_EXECUTION';
      intent.uncertain = false;
      intent.request = undefined;
      if (!superseded) intent.dispatched = false;
      // Under a proven CAS rejection one ordinary foreground target can acquire a fresh revision.
      if (!casChanged || attempt !== 0 || this.tail !== undefined || intent.baseline !== undefined ||
        intent.anchor.retainedProgressReceipt !== undefined || intent.background) throw settlement.error;
      request = await this.prepare(intent);
    }
    throw new Error('READING_PRESENTED_PROGRESS_RETRY_CONFLICT');
  }

  private async reconcileAfterCasFence(request: ReadingPositionSaveRequest, unresolved: Error):
    Promise<ReadingProgressSettlement | undefined> {
    const observed = await this.position.read(this.identity, request.current);
    if (!observed.progressRevision || observed.progressRevision === request.expectedProgressRevision) throw unresolved;
    // The original CAS can no longer win. Query once more for a commit that raced the previous read.
    return this.position.reconcileSave(request);
  }

  private async prepare(intent: PresentedProgressIntent): Promise<ReadingPositionSaveRequest> {
    const canPrepare = (): boolean => !this.retired && this.tail === undefined && intent.valid() && intent.admitted();
    if (!canPrepare()) throw new Error('READING_PRESENTED_PROGRESS_SUPERSEDED');
    if (intent.anchor.retainedProgressReceipt !== undefined && intent.anchor.deviceId === undefined) {
      const record = this.runtime.background?.getReadingRecordGateway();
      if (record === undefined) throw new BookRequestNotDispatchedError('READING_RETAINED_RECENCY_NOT_DISPATCHED');
      intent.anchor.deviceId = await record.currentDeviceId();
    }
    let current: LocalReadingProgressState;
    try {
      current = await this.position.read(this.identity, canPrepare);
    } catch (error) {
      if (intent.background && intent.sourceSwitch === undefined &&
        intent.anchor.retainedProgressReceipt === undefined &&
        this.isTransientPrepareError(error) && canPrepare()) {
        intent.awaitingAdmission = true;
      }
      throw error;
    }
    if (!canPrepare()) throw new Error('READING_PRESENTED_PROGRESS_SUPERSEDED');
    const revision = current.progressRevision;
    if (!revision) throw new Error('READING_PRESENTED_PROGRESS_REVISION_MISSING');
    const anchor = intent.anchor;
    const retained = anchor.retainedProgressReceipt;
    if (retained !== undefined && (revision !== retained.progressRevision || current.kind !== 'restored' ||
      current.progress.chapterIndex !== anchor.chapterIndex || current.progress.chapterOffset !== anchor.chapterOffset ||
      current.progress.chapterProgress !== anchor.chapterProgress || current.progress.updatedAt !== retained.updatedAt ||
      current.progress.locationRevision !== retained.locationRevision ||
      (anchor.bodyVersion !== undefined && current.progress.bodyVersion !== anchor.bodyVersion) ||
      (anchor.processingVersion !== undefined && current.progress.processingVersion !== anchor.processingVersion))) {
      throw new Error('READING_RETAINED_PROGRESS_CHANGED');
    }
    if (intent.baseline !== undefined && (current.kind !== intent.baseline.kind || revision !== intent.baseline.progressRevision)) {
      const ownTransition = this.lastConfirmedTransitions.get(intent.sessionId ?? '');
      const matchesOwnTransition = ownTransition !== undefined &&
        intent.baseline.progressRevision === ownTransition.fromRevision &&
        revision === ownTransition.toRevision;
      if (!matchesOwnTransition) {
        throw new Error('READING_PRESENTED_PROGRESS_RECOVERY_CONFLICT');
      }
    }
    const request: ReadingPositionSaveRequest = {
      identity: this.identity, chapterTitle: intent.title, anchor, layout: intent.layout,
      operationId: intent.sourceSwitch === undefined ? util.generateRandomUUID() : '',
      expectedProgressRevision: revision,
      current: (): boolean => !this.retired,
      dispatch: {
        canDispatch: (): boolean => !this.retired && (intent.dispatched ?
          intent.sourceSwitch !== undefined || intent.valid() : canPrepare()),
        onDispatch: (): void => { intent.dispatched = true; },
      },
    };
    intent.request = request;
    return request;
  }

  private isTransientPrepareError(error: unknown): boolean {
    if (readingProgressWriteDidNotExecute(error)) return true;
    if (isHostCoreRequestTimeout(error)) return true;
    const failure = readingProgressWriteFailure(error);
    if (failure === undefined) return false;
    if (failure.retryable === true) return true;
    const code = failure.code;
    return code === 'BUSY' || code === 'TIMEOUT' || code === 'RESOURCE_EXHAUSTED' || code === 'TRANSACTION_PENDING';
  }

  private async writeSourceSwitch(intent: PresentedProgressIntent, request: ReadingPositionSaveRequest,
    sourceSwitch: ReadingSessionProgressAccess): Promise<LocalReadingProgress> {
    const replay = intent.uncertain;
    const current = request.current as () => boolean;
    let stored: LocalReadingProgress;
    try {
      stored = await sourceSwitch.write(request.chapterTitle, request.anchor, request.layout,
        current, request.expectedProgressRevision as string, request.dispatch as BookRequestOptions);
    } catch (error) {
      const failure = readingProgressWriteFailure(error);
      const nonExecution = readingProgressWriteDidNotExecute(error);
      if (!replay && (error instanceof BookRequestNotDispatchedError || nonExecution || failure?.code === 'INVALID_PARAMS')) {
        intent.request = undefined;
        intent.dispatched = false;
        if (nonExecution) throw new BookRequestNotDispatchedError((error as Error).message);
      } else {
        intent.dispatched = true;
        intent.uncertain = true;
      }
      throw error;
    }
    if (replay) {
      try {
        if (await sourceSwitch.receiptIsCurrent(stored)) return stored;
      } catch (_) {
        // A replay remains a durable receipt even if the live projection cannot be checked.
      }
      return { ...stored, sourceCanonicalHistorical: true } as ReadingSessionProgressReceipt;
    }
    return stored;
  }

  private assertCurrent(): void {
    if (this.retired) throw new Error('READING_PRESENTED_PROGRESS_INVALIDATED');
  }

  private clearBackgroundTimer(): void {
    if (this.backgroundTimer === -1) return;
    clearTimeout(this.backgroundTimer);
    this.backgroundTimer = -1;
  }

  private scheduleBackground(): void {
    if (this.retired || this.backgroundTimer !== -1 || this.backgroundAttempts >= 3 ||
      (this.active?.background !== true && this.tail?.background !== true)) return;
    const delay = [1000, 5000, 30000][this.backgroundAttempts++];
    this.backgroundTimer = setTimeout((): void => {
      this.backgroundTimer = -1;
      this.startDrain();
    }, delay);
  }
}

export function readingSessionProgressOwner(runtime: ReadingGatewayRuntime, sourceId: string,
  bookId: string): ReadingSessionProgressOwner {
  const progress = runtimeProgressOwners(runtime);
  const key = JSON.stringify([sourceId, bookId]);
  let owner = progress.books.get(key);
  if (owner === undefined) {
    owner = new ReadingSessionProgressOwner(runtime, sourceId, bookId);
    if (progress.acceptingNew) progress.books.set(key, owner);
    else owner.retire();
  }
  return owner;
}

export function freezeReadingSessionProgress(runtime: ReadingGatewayRuntime): void {
  const progress = runtimeProgressOwners(runtime);
  progress.acceptingNew = false;
  for (const owner of progress.books.values()) owner.freezeAdmission();
}

/** Background and orderly runtime close wait for admitted writes before flushing Core storage. */
export async function flushReadingSessionProgress(runtime: ReadingGatewayRuntime, retire = false): Promise<void> {
  const books = owners.get(runtime)?.books;
  if (books === undefined) return;
  const snapshot = Array.from(books.values());
  const results = await Promise.allSettled(snapshot.map(owner => owner.awaitPersistence()));
  if (retire) {
    for (const owner of Array.from(books.values())) owner.retire();
  } else {
    for (const owner of snapshot) owner.releaseIfIdle();
  }
  for (const result of results) {
    if (result.status === 'rejected') throw result.reason as Error;
  }
}
