import type { Want } from '@kit.AbilityKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { errorMessageOf } from '../../../common/ErrorMessage';
import { localImportFailure } from '../../../common/LocalBookImportContracts';
import { LocalBookImportGateway } from '../../../features/bookshelf/application/LocalBookImportGateway';
import { ReaderCoreGateway, type ShelfBook } from '../../ReaderCoreGateway';
import type { ReaderRuntimeOwner } from '../../ReaderRuntimeOwner';
import { ReaderThemeHost } from '../../ReaderThemeHost';
import { ReaderSystemFileOpenQueue, SystemFileOpenRecoveryPendingError,
  type ReaderSystemFileOpenOutcome,
  type ReaderSystemFileOpenResult } from './ReaderSystemFileOpenQueue';
import { extractSystemFileOpenUris } from './SystemFileOpenUriParser';

export interface ReaderSystemFileOpenNavigationLease {
  dispose(): void;
  onHostDisposed(host: ReaderSystemFileOpenHost): void;
}

/** Platform Want/URI handling remains outside ArkUI. Original files are read-only. */
export class ReaderSystemFileOpenHost {
  private readonly queue: ReaderSystemFileOpenQueue;
  private activeNavigation: ReaderSystemFileOpenNavigationLease | undefined = undefined;

  constructor(owner: ReaderRuntimeOwner, ready: Promise<void> | (() => Promise<void>)) {
    this.queue = new ReaderSystemFileOpenQueue(async (uri: string,
      isCurrent: () => boolean): Promise<ReaderSystemFileOpenOutcome> => {
      // Copy while the system's temporary URI grant is live; Core mutation
      // waits for the existing restore/reset recovery barrier.
      const selection = await owner.localBooks.prepareSystemLocalBookInput(uri);
      if (selection.state === 'failed') return { failure: selection.failure };
      const gateway = new LocalBookImportGateway(owner);
      let handedToImport = false;
      let stageOwnedByCommit = false;
      try {
        try {
          await (typeof ready === 'function' ? ready() : ready);
        } catch (error) {
          throw new SystemFileOpenRecoveryPendingError(errorMessageOf(error));
        }
        if (!isCurrent()) return {};
        // Startup permits a recoverable UI after a failed recovery attempt;
        // that is not permission to mutate data over an unfinished restore.
        try {
          await ReaderThemeHost.prepareUserChange();
        } catch (error) {
          throw new SystemFileOpenRecoveryPendingError(errorMessageOf(error));
        }
        if (!isCurrent()) return {};
        const core = new ReaderCoreGateway(owner);
        const existing = await core.loadShelfBook('local', selection.input.bookId);
        if (!isCurrent()) return {};
        if (existing !== undefined) {
          // Content hash is the Core identity. Opening the same bytes again
          // must not reparse/upsert metadata, migrate positions or reset progress.
          stageOwnedByCommit = true;
          try {
            await owner.localBooks.commitLocalBookInput(selection.input);
          } catch (error) {
            try { owner.localBooks.releaseActiveLocalBookStage(selection.input); }
            catch (_) { /* Preserve the commit failure; startup scan retains unconfirmed stages. */ }
            return { failure: localImportFailure(errorMessageOf(error), true) };
          }
          return { book: existing };
        }
        handedToImport = true;
        const batch = await gateway.importPreparedSelections([selection]);
        const item = batch.items[0];
        if (item?.state !== 'success') return { failure: item?.failure ??
          { code: 'unknown', message: '导入未完成，已保存的数据会保留，请重试' } };
        let book: ShelfBook | undefined;
        try {
          book = await core.loadShelfBook('local', selection.input.bookId);
        } catch (_) {
          // The confirmed import remains saved when the navigation readback fails.
        }
        return book !== undefined ? { book } :
          { failure: { code: 'recoveryPending', message: '文件已保存，请返回书架重试打开' } };
      } finally {
        if (!handedToImport && !stageOwnedByCommit) await gateway.releaseUnusedSelections([selection]);
      }
    });
  }

  receive(want: Want): void {
    if (want.action !== 'ohos.want.action.viewData') return;
    const uris = extractSystemFileOpenUris(typeof want.uri === 'string' ? want.uri : undefined, want.parameters, 10);
    for (const uri of uris) {
      if (this.queue.enqueue(uri) === 'full') {
        // Never log the user's URI or filenames. A bounded queue prevents an
        // exported Ability from allocating unbounded private staging files.
        hilog.warn(0x5244, 'Reader', 'System file open queue is full');
        break;
      }
    }
  }

  peek(): ReaderSystemFileOpenResult | undefined { return this.queue.peek(); }

  subscribe(listener: () => void): () => void { return this.queue.subscribe(listener); }

  acknowledge(id: number): void { this.queue.acknowledge(id); }

  claimNavigation(host: ReaderSystemFileOpenNavigationLease): ReaderSystemFileOpenNavigationLease | undefined {
    const previous = this.activeNavigation;
    this.activeNavigation = host;
    return previous;
  }

  releaseNavigation(host: ReaderSystemFileOpenNavigationLease): void {
    if (this.activeNavigation === host) this.activeNavigation = undefined;
  }

  ownsNavigation(host: ReaderSystemFileOpenNavigationLease): boolean {
    return this.activeNavigation === host;
  }

  dispose(): void {
    const activeNavigation = this.activeNavigation;
    this.activeNavigation = undefined;
    activeNavigation?.onHostDisposed(this);
    this.queue.dispose();
  }
}
