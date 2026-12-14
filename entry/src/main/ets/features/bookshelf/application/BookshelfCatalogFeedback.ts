import type { BookshelfCatalogSnapshot } from './BookshelfFlowGateway';

export interface BookshelfCatalogFeedback {
  readonly message: string;
  readonly key: string;
  readonly tone: 'info' | 'success' | 'error';
}

/** Projects edge-transition toast feedback from BookshelfCatalogSnapshot changes.
 * The initial attach snapshot establishes baseline state without replaying stale feedback. */
export class BookshelfCatalogFeedbackProjection {
  private initialized: boolean = false;
  private manualRunning: boolean = false;
  private reconciling: boolean = false;
  private generation: number = 0;
  private reconcileAttempt: number = 0;

  accept(snapshot: BookshelfCatalogSnapshot): BookshelfCatalogFeedback | undefined {
    const prevManual = this.manualRunning;
    const prevReconciling = this.reconciling;
    const prevGeneration = this.generation;
    this.manualRunning = snapshot.manualRunning;
    this.reconciling = snapshot.reconciling;
    this.generation = snapshot.generation;
    if (!this.initialized) {
      this.initialized = true;
      return undefined;
    }
    if (snapshot.manualRunning) {
      if (!prevManual || snapshot.generation !== prevGeneration) {
        return {
          message: '正在检查更新…',
          key: `bookshelf-catalog:${snapshot.generation}:start`,
          tone: 'info',
        };
      }
      return undefined;
    }
    if (prevManual) {
      return this.terminalFeedback(snapshot, false);
    }
    if (prevReconciling && !snapshot.reconciling) {
      return this.terminalFeedback(snapshot, true);
    }
    return undefined;
  }

  private terminalFeedback(snapshot: BookshelfCatalogSnapshot, reconciled: boolean): BookshelfCatalogFeedback | undefined {
    const facts = snapshot.facts;
    if (facts === undefined || facts.message === undefined) return undefined;
    const tone: 'info' | 'success' | 'error' = facts.fact === 'current'
      ? (facts.value?.total === 0 ? 'info' : 'success')
      : 'error';
    if (reconciled) {
      this.reconcileAttempt += 1;
      return {
        message: facts.message,
        key: `bookshelf-catalog:${facts.generation}:reconcile:${this.reconcileAttempt}:${facts.fact}`,
        tone,
      };
    }
    return {
      message: facts.message,
      key: `bookshelf-catalog:${facts.generation}:${facts.fact}`,
      tone,
    };
  }
}
