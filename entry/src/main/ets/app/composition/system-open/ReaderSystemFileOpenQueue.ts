import type { ShelfBook } from '../../ReaderCoreGatewayTypes';
import type { LocalImportFailure } from '../../../common/LocalBookImportContracts';

export interface ReaderSystemFileOpenOutcome {
  book?: ShelfBook;
  failure?: LocalImportFailure;
}

export interface ReaderSystemFileOpenResult extends ReaderSystemFileOpenOutcome {
  id: number;
}

interface PendingSystemFileOpen { id: number; uri: string; }

class SystemFileOpenSequence {
  next: number = 0;
}

export class SystemFileOpenRecoveryPendingError extends Error {
  readonly code: 'recoveryPending' = 'recoveryPending';

  constructor(detail: string = '') {
    super(detail.length > 0 ? detail : '正在恢复应用数据，请稍后重试打开文件');
    this.name = 'SystemFileOpenRecoveryPendingError';
  }
}

/** A transient delivery queue, not a second bookshelf or durable import store. */
export class ReaderSystemFileOpenQueue {
  private static readonly sequence: SystemFileOpenSequence = new SystemFileOpenSequence();
  private pending: PendingSystemFileOpen[] = [];
  private result: ReaderSystemFileOpenResult | undefined = undefined;
  private readonly listeners: Set<() => void> = new Set<() => void>();
  private running: boolean = false;
  private disposed: boolean = false;
  private readonly open: (uri: string, isCurrent: () => boolean) => Promise<ReaderSystemFileOpenOutcome>;

  constructor(open: (uri: string, isCurrent: () => boolean) => Promise<ReaderSystemFileOpenOutcome>) {
    this.open = open;
  }

  enqueue(uri: string): 'accepted' | 'duplicate' | 'full' | 'closed' {
    if (this.disposed) return 'closed';
    const existingIndex = this.pending.findIndex((item: PendingSystemFileOpen): boolean => item.uri === uri);
    if (existingIndex >= 0) {
      const existing = this.pending[existingIndex];
      // Allow retrying the same URI when its previous attempt settled with a failure.
      if (this.result?.id === existing.id && this.result.failure !== undefined) {
        this.result = undefined;
        this.pending.splice(existingIndex, 1);
      } else {
        return 'duplicate';
      }
    }
    // Includes the active item and a completed result waiting for a mounted UI.
    if (this.pending.length >= 10) return 'full';
    this.pending.push({ id: ++ReaderSystemFileOpenQueue.sequence.next, uri });
    void this.drain();
    return 'accepted';
  }

  peek(): ReaderSystemFileOpenResult | undefined { return this.result; }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    try {
      listener();
    } catch (_) {
      /* Initial notification failure must not prevent returning the unsubscribe handle. */
    }
    return (): void => { this.listeners.delete(listener); };
  }

  acknowledge(id: number): void {
    if (this.result?.id !== id) return;
    this.result = undefined;
    this.pending.shift();
    void this.drain();
  }

  dispose(): void {
    this.disposed = true;
    this.listeners.clear();
    this.pending = [];
    this.result = undefined;
  }

  private notifyListeners(): void {
    for (const listener of Array.from(this.listeners)) {
      if (!this.listeners.has(listener)) continue;
      try { listener(); } catch (_) { /* A failing observer must not starve sibling observers. */ }
    }
  }

  private classifyOpenError(error: unknown): LocalImportFailure {
    if (error instanceof SystemFileOpenRecoveryPendingError) {
      return { code: 'recoveryPending', message: '正在恢复应用数据，请稍后重试打开文件' };
    }
    return { code: 'readFailed', message: '文件读取失败，请从文件管理器重新打开' };
  }

  private async drain(): Promise<void> {
    if (this.disposed || this.running || this.result !== undefined || this.pending.length === 0) return;
    const item = this.pending[0];
    this.running = true;
    let outcome: ReaderSystemFileOpenOutcome;
    try {
      outcome = await this.open(item.uri, (): boolean => !this.disposed);
    } catch (error) {
      outcome = { failure: this.classifyOpenError(error) };
    }
    this.running = false;
    if (this.disposed) return;
    this.result = { id: item.id, book: outcome.book, failure: outcome.failure };
    // A detached/rebuilt Index consumes this retained result on subscribe.
    this.notifyListeners();
  }
}
